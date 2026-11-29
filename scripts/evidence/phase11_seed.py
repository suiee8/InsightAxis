"""Run the fixed archive replay serially and record per-scope Linux acceptance evidence."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from insightaxis_api.evidence_archive import MARKETS


def request(base: str, path: str, data: dict | None = None) -> dict:
    req = Request(base + path, json.dumps(data).encode() if data is not None else None)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urlopen(req, timeout=20) as response:
        return json.load(response)


def memory_kib(roots: list[int]) -> int:
    processes = [
        tuple(map(int, line.split()))
        for line in subprocess.check_output(
            ["ps", "-eo", "pid=,ppid=,rss="], text=True
        ).splitlines()
    ]
    descendants = set(roots)
    while True:
        found = {
            pid for pid, parent, _ in processes if parent in descendants
        } - descendants
        if not found:
            return sum(rss for pid, _, rss in processes if pid in descendants)
        descendants.update(found)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:18130")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--pids",
        type=int,
        nargs="+",
        required=True,
        help="API and web process tree roots",
    )
    parser.add_argument(
        "--commit", required=True, help="Exact deployed replay source revision"
    )
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--ledger", type=Path)
    parser.add_argument("--study-report", type=Path)
    parser.add_argument("--archive-end", default="2025-03-01")
    args = parser.parse_args()
    study = (args.archive, args.ledger, args.study_report)
    if any(study) and not all(study):
        parser.error(
            "Set --archive, --ledger and --study-report together for automatic benchmark reporting."
        )
    if all(study) and not args.ledger.is_file():
        parser.error("Start the API and select its existing ledger before seeding.")
    output = args.output
    output.parent.mkdir(parents=True, exist_ok=True)
    failures = 0
    symbols = sorted(
        MARKETS,
        key=lambda symbol: (
            symbol.split("/")[0] not in {"BTC", "ETH"},
            MARKETS.index(symbol),
        ),
    )
    for symbol in symbols:
        for timeframe in ("4h", "1d"):
            scope = {"venue": "binance", "symbol": symbol, "timeframe": timeframe}
            key = urlencode(scope)
            stats = f"/api/v1/evidence/stats?{key}"
            started = time.monotonic()
            peak = memory_kib(args.pids)
            row = dict(scope)
            try:
                value = request(args.url, stats)
                previous = value.get("replay_provenance") or {}
                reused = bool(
                    value["replay_id"]
                    and previous.get("code_commit") == args.commit
                    and previous.get("fee_bps") == 10
                    and previous.get("slippage_bps") == 2
                    and set(value["stress"]) == {"1x", "2x", "3x"}
                )
                if not reused:
                    request(args.url, "/api/evidence/replay", scope)
                    deadline = started + 900
                    while time.monotonic() < deadline:
                        time.sleep(0.4)
                        peak = max(peak, memory_kib(args.pids))
                        job = request(args.url, f"/api/evidence/replay?{key}")
                        if job["status"] == "failed":
                            raise RuntimeError(job["detail"])
                        if job["status"] == "done":
                            break
                    else:
                        raise TimeoutError("Replay did not finish within 900 seconds.")
                    value = request(args.url, stats)
                    if (
                        value["replay_id"] is None
                        or value["replay_provenance"]["code_commit"] != args.commit
                    ):
                        raise RuntimeError(
                            "Expected committed replay was not returned."
                        )
                run = request(
                    args.url, f"/api/v1/replay/runs/{value['replay_id']}?trades=0"
                )
                row.update(
                    status="reused" if reused else "done",
                    run_id=value["replay_id"],
                    provenance=run["summary"]["provenance"],
                    series=value["stress"],
                )
            except (OSError, RuntimeError, KeyError, ValueError) as exc:
                row.update(status="failed", detail=str(exc))
                failures += 1
            row.update(
                seconds=round(time.monotonic() - started, 3),
                peak_rss_mib=round(peak / 1024, 2),
            )
            with output.open("a", encoding="utf-8") as stream:
                stream.write(json.dumps(row, allow_nan=False) + "\n")
            print(
                f"{symbol} {timeframe} {row['status']} {row['seconds']}s "
                f"{row['peak_rss_mib']} MiB {row.get('detail', row.get('run_id'))}",
                flush=True,
            )
    if failures:
        return 1
    if all(study):
        return subprocess.run(
            [
                sys.executable,
                str(Path(__file__).with_name("phase11_full_statistics.py")),
                "--archive",
                str(args.archive),
                "--ledger",
                str(args.ledger),
                "--report",
                str(args.study_report),
                "--end",
                args.archive_end,
            ],
            check=False,
        ).returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
