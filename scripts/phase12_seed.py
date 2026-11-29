"""Resume the published, receipt-gated full-window replay one scope at a time."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import subprocess
import time
from contextlib import contextmanager
from ctypes import wintypes
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "data" / "phase12" / "seed-progress.json"
FINGERPRINT = "31d9c93011551bf2"
START = 1633046400000
END = 1740787200000
HOLDOUT_START = 1741564800000


class MemoryCounters(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("faults", wintypes.DWORD),
        ("peak", ctypes.c_size_t), ("working_set", ctypes.c_size_t),
        ("remaining", ctypes.c_size_t * 6),
    ]


def rss_mib(pids: list[int]) -> float | None:
    if not pids:
        return None
    if os.name != "nt":
        sample = subprocess.run(
            ["ps", "-o", "rss=", "-p", ",".join(map(str, pids))],
            capture_output=True, text=True, check=False,
        )
        return round(sum(int(line) for line in sample.stdout.split()) / 1024, 1) if sample.stdout.strip() else None
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    memory = ctypes.windll.psapi.GetProcessMemoryInfo
    memory.argtypes = [wintypes.HANDLE, ctypes.POINTER(MemoryCounters), wintypes.DWORD]
    total = 0
    for pid in pids:
        process = kernel.OpenProcess(0x410, False, pid)
        if not process:
            return None
        try:
            counters = MemoryCounters(size=ctypes.sizeof(MemoryCounters))
            if not memory(process, ctypes.byref(counters), counters.size):
                return None
            total += counters.working_set
        finally:
            kernel.CloseHandle(process)
    return round(total / 1024**2, 1)


def request(base: str, path: str, payload: dict | None = None) -> dict:
    body = json.dumps(payload).encode() if payload is not None else None
    req = Request(base + path, data=body, headers={"Content-Type": "application/json"} if body else {})
    try:
        with urlopen(req, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        detail = json.load(error).get("detail", f"HTTP {error.code}")
        raise RuntimeError(detail) from error


def publish(state: dict) -> None:
    temp = STATE.with_suffix(".tmp")
    state["updated_at"] = int(time.time() * 1000)
    temp.write_text(json.dumps(state, allow_nan=False) + "\n", encoding="utf-8")
    for attempt in range(5):
        try:
            temp.replace(STATE)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.05)


@contextmanager
def single_batch():
    STATE.parent.mkdir(parents=True, exist_ok=True)
    with STATE.with_suffix(".lock").open("ab+") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def matches(base: str, scope: dict, revision: str) -> str | None:
    query = urlencode({**scope, "verified": "true"})
    runs = request(base, f"/api/v1/replay/runs?{query}")["runs"]
    for run in runs:
        summary = run["summary"]
        provenance = summary.get("provenance") or {}
        if (
            run["fingerprint"] == FINGERPRINT and run["fee_bps"] == 10 and run["slippage_bps"] == 2
            and summary.get("pre_holdout") and summary.get("archive_verified") and summary.get("full_window")
            and START <= run["first_ts"] <= run["last_ts"] <= END < HOLDOUT_START
            and START <= provenance.get("resolution_last_ts", 0) < END
            and provenance.get("code_commit") == revision and provenance.get("decision_code_commit") == revision
            and provenance.get("archive_receipt_sha256") and set(summary["stress"]) == {"1x", "2x", "3x"}
        ):
            return run["id"]
    return None


def scopes(archive: dict) -> list[dict]:
    if archive["status"] != "available" or archive["end_exclusive"] != "2025-03-01":
        raise RuntimeError("The verified archive must end on 2025-03-01 UTC, exclusive.")
    coverage = {(x["market"], x["symbol"], x["timeframe"]) for x in archive["series"]}
    return [
        {"venue": "binance", "symbol": symbol, "timeframe": interval}
        for symbol in archive["replay_symbols"]
        for interval in ("4h", "1d")
        if ("um" if ":" in symbol else "spot", symbol.split(":")[0].replace("/", ""), interval) in coverage
    ]


def seed(base: str, revision: str, pids: list[int], only: set[tuple[str, str]]) -> int:
    jobs = scopes(request(base, "/api/v1/evidence/health"))
    if only:
        jobs = [scope for scope in jobs if (scope["symbol"], scope["timeframe"]) in only]
    if not jobs:
        raise RuntimeError("No requested imported markets and intervals are available.")
    previous = json.loads(STATE.read_text(encoding="utf-8")) if STATE.is_file() else {}
    prior = {(j["symbol"], j["timeframe"]): j for j in previous.get("jobs", [])} if previous.get("revision") == revision else {}
    state = {"source": "Replayed", "revision": revision, "fingerprint": FINGERPRINT,
             "archive_end": END, "started_at": int(time.time() * 1000), "state": "running", "jobs": jobs,
             "peak_rss_mib": None, "eta_seconds": None}
    for scope in jobs:
        scope["status"] = "queued"
    publish(state)
    attempt_start = time.monotonic()
    service_peak = rss_mib(pids)
    measured: dict[str, list[float]] = {"4h": [], "1d": []}
    try:
        for scope in jobs:
            key = {k: scope[k] for k in ("venue", "symbol", "timeframe")}
            route = "/api/evidence/replay?" + urlencode(key)
            started = time.monotonic()
            peak = rss_mib(pids)
            try:
                saved = matches(base, key, revision)
                if saved:
                    scope.update(status="reused", run_id=saved)
                    original = prior.get((scope["symbol"], scope["timeframe"]), {})
                    scope.update({key: original[key] for key in ("seconds", "peak_rss_mib") if key in original})
                    print(f"{scope['symbol']} {scope['timeframe']} reused {saved}", flush=True)
                    publish(state)
                    continue
                existing = request(base, route)
                if existing["status"] != "running":
                    request(base, "/api/evidence/replay", key)
                scope["status"] = "running"
                while time.monotonic() - started < 1800:
                    sample = rss_mib(pids)
                    if sample is not None:
                        peak = max(peak or 0, sample)
                        service_peak = max(service_peak or 0, sample)
                    job = request(base, route)
                    scope.update(completed=job.get("completed"), total=job.get("total"))
                    elapsed = time.monotonic() - started
                    scope["seconds"] = round(elapsed, 1)
                    phase = scope["timeframe"]
                    estimates = {tf: sum(values) / len(values) if values else (86 if tf == "4h" else 10)
                                 for tf, values in measured.items()}
                    remaining = max(0, estimates[phase] - elapsed)
                    if scope["completed"] and scope["total"]:
                        remaining = elapsed * (scope["total"] - scope["completed"]) / scope["completed"]
                    state["eta_seconds"] = round(remaining + sum(estimates[item["timeframe"]]
                                                                for item in jobs if item["status"] == "queued"))
                    state["peak_rss_mib"] = service_peak
                    publish(state)
                    if job["status"] == "failed":
                        raise RuntimeError(job.get("detail") or "The archive gate rejected this scope.")
                    if job["status"] == "done":
                        break
                    time.sleep(1)
                else:
                    raise TimeoutError("Worker has not returned a completed run after 30 minutes.")
                saved = matches(base, key, revision)
                if not saved:
                    raise RuntimeError("A compatible, receipt-verified full-history run was not persisted.")
                duration = round(time.monotonic() - started, 1)
                measured[scope["timeframe"]].append(duration)
                scope.update(status="done", run_id=saved, seconds=duration, peak_rss_mib=peak)
            except (OSError, RuntimeError, KeyError, ValueError) as exc:
                scope.update(status="failed", detail=str(exc), seconds=round(time.monotonic() - started, 1), peak_rss_mib=peak)
            print(f"{scope['symbol']} {scope['timeframe']} {scope['status']} {scope.get('seconds')}s "
                  f"{scope.get('peak_rss_mib')} MiB {scope.get('detail') or scope['run_id']}", flush=True)
            publish(state)
    finally:
        pending = any(job["status"] in {"queued", "running"} for job in jobs)
        state.update(state="interrupted" if pending else "finished", eta_seconds=None,
                     duration_seconds=round(time.monotonic() - attempt_start, 1), peak_rss_mib=service_peak)
        publish(state)
    return int(any(job["status"] == "failed" for job in jobs))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:3012")
    parser.add_argument("--commit", required=True)
    parser.add_argument("--pids", type=int, nargs="*", default=[])
    parser.add_argument("--only", action="append", default=[], metavar="MARKET@INTERVAL")
    args = parser.parse_args()
    parsed = urlparse(args.url)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost"}:
        parser.error("Use the local loopback replay worker.")
    if len(args.commit) != 40 or any(letter not in "0123456789abcdef" for letter in args.commit):
        parser.error("Supply the 40-character published worker revision.")
    only = {tuple(scope.rsplit("@", 1)) for scope in args.only}
    if any(len(scope) != 2 for scope in only):
        parser.error("--only expects MARKET@INTERVAL")
    with single_batch():
        return seed(args.url.rstrip("/"), args.commit, args.pids, only)


if __name__ == "__main__":
    raise SystemExit(main())
