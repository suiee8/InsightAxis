"""Report import coverage, data-integrity counts, and aggregate-trade volume reconciliation."""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from datetime import date
from itertools import groupby
from pathlib import Path

import duckdb
from binance_import import CORE, DATASETS, FORMAT, OTHER, epoch_ms, partitions, sha256

PARQUET_NAME = re.compile(r"(?:part-[0-9]{5,}|flow)\.parquet")


def check_parquet(directory: Path, expected: dict[str, str]) -> dict[str, list[str]]:
    invalid_names = sorted(
        name for name in expected if not PARQUET_NAME.fullmatch(name)
    )
    if invalid_names:
        return {"invalid_receipt_names": invalid_names}
    try:
        files = (
            {
                file.name: file
                for file in directory.iterdir()
                if file.suffix == ".parquet"
            }
            if directory.exists()
            else {}
        )
    except OSError:
        return {"unreadable": ["."]}
    problems: dict[str, list[str]] = {}
    for category, names in (
        ("missing", expected.keys() - files.keys()),
        ("unexpected", files.keys() - expected.keys()),
    ):
        if names:
            problems[category] = sorted(names)
    for name in sorted(expected.keys() & files.keys()):
        try:
            if sha256(files[name]) != expected[name]:
                problems.setdefault("digest_mismatch", []).append(name)
        except OSError:
            problems.setdefault("unreadable", []).append(name)
    return problems


def boundary_flags(previous: dict, current: dict, dataset: str) -> Counter:
    flags: Counter = Counter()
    if previous["last"] is None or current["first"] is None:
        return flags
    distance = current["first"] - previous["last"]
    if distance < 0:
        flags["boundary_timestamp_reversals"] += 1
    if dataset == "aggTrades":
        difference = current["first_id"] - previous["last_id"]
        if difference <= 0:
            flags["boundary_id_repeats_or_reversals"] += 1
        elif difference > 1:
            flags["boundary_missing_trade_ids"] += difference - 1
    elif dataset != "liquidationSnapshot":
        step = current["first_step"]
        if distance == 0:
            flags["boundary_duplicate_timestamps"] += 1
        elif step and distance > step:
            flags["boundary_missing_intervals"] += (distance - 1) // step
    first, last = current["first_price"], previous["last_price"]
    if (
        first
        and last
        and min(first, last) > 0
        and max(first, last) / min(first, last) > 1.5
    ):
        flags["boundary_price_jumps_over_50pct"] += 1
    return flags


def audit(
    db: duckdb.DuckDBPyConnection,
    start: date,
    end: date,
    liquidation: tuple[date, date] | None,
    *,
    parquet_root: Path | None = None,
    reconcile_volume: bool = True,
) -> dict:
    formats = [
        row[0] for row in db.execute("SELECT DISTINCT format FROM archives").fetchall()
    ]
    if len(formats) > 1 or any(value not in (1, FORMAT) for value in formats):
        raise ValueError(f"unsupported or mixed archive receipt formats: {formats}")
    receipts = {
        key: (status, json.loads(report))
        for key, status, report in db.execute(
            "SELECT key, status, report FROM archives"
        ).fetchall()
    }
    plan = partitions(start, end, CORE + OTHER, ("spot", "um"), DATASETS, liquidation)
    coverage = []
    summary: Counter = Counter()
    for group, requested in groupby(
        plan, lambda p: (p.symbol, p.market, p.dataset, p.interval)
    ):
        totals: Counter = Counter()
        flags: Counter = Counter()
        unavailable = []
        flagged = []
        parquet_issues = []
        previous = None
        for partition in requested:
            totals["planned"] += 1
            state, report = receipts.get(partition.key, ("not_imported", {}))
            totals[state] += 1
            if state != "imported":
                unavailable.append({"date": str(partition.start), "status": state})
                previous = None
                continue
            totals["rows"] += report["rows"]
            totals[
                "checksums_verified" if report["verified"] else "checksums_unavailable"
            ] += 1
            flags.update(report["flags"])
            observed = Counter(
                {k: v for k, v in report["flags"].items() if k != "expected_rows" and v}
            )
            if previous is not None:
                boundary = boundary_flags(previous, report, partition.dataset)
                flags.update(boundary)
                observed.update(boundary)
            if observed:
                flagged.append({"date": str(partition.start), "flags": dict(observed)})
            if parquet_root is not None:
                problems = check_parquet(
                    parquet_root / partition.key, report["parquet_sha256"]
                )
                if problems:
                    if any(
                        category in problems
                        for category in (
                            "invalid_receipt_names",
                            "unexpected",
                            "digest_mismatch",
                        )
                    ):
                        status = "corrupt"
                    else:
                        status = "unavailable"
                    totals[f"parquet_{status}"] += 1
                    parquet_issues.append(
                        {"date": str(partition.start), "status": status, **problems}
                    )
                else:
                    totals["parquet_verified"] += 1
            previous = report
        summary.update({key: value for key, value in totals.items() if key != "rows"})
        coverage.append(
            {
                **dict(
                    zip(
                        ("symbol", "market", "dataset", "timeframe"), group, strict=True
                    )
                ),
                **totals,
                "flags": dict(flags),
                "unavailable_partitions": unavailable,
                "flagged_partitions": flagged,
                "parquet_issues": parquet_issues,
            }
        )
    reconciliation = []
    volume_status = "skipped" if not reconcile_volume else "unavailable"
    if reconcile_volume and (
        summary["parquet_corrupt"] or summary["parquet_unavailable"]
    ):
        volume_status = "blocked_parquet_integrity"
    elif (
        reconcile_volume
        and db.execute(
            "SELECT 1 FROM duckdb_views() WHERE view_name = 'volume_flow'"
        ).fetchone()
    ):
        rows = db.execute(
            """
            SELECT symbol, market, timeframe, count(*) AS bars,
                count_if(complete) AS complete, count_if(matched) AS matched,
                count_if(complete AND NOT matched) AS mismatched,
                count_if(NOT complete) AS incomplete,
                max(buy_discrepancy) AS max_buy_error_base_units,
                max(volume_discrepancy) AS max_total_error_base_units
            FROM volume_flow WHERE ts >= ? AND ts < ?
            GROUP BY symbol, market, timeframe ORDER BY symbol, market, timeframe
        """,
            [epoch_ms(start), epoch_ms(end)],
        )
        columns = [column[0] for column in rows.description]
        reconciliation = [
            dict(zip(columns, row, strict=True)) for row in rows.fetchall()
        ]
        volume_status = "checked"
    return {
        "window_utc": [str(start), str(end)],
        "liquidation_window_utc": list(map(str, liquidation)) if liquidation else None,
        "receipt_format": formats[0] if formats else None,
        "partition_summary": dict(summary),
        "parquet_verification_requested": parquet_root is not None,
        "coverage": coverage,
        "volume_reconciliation_status": volume_status,
        "volume_reconciliation": reconciliation,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/evidence"))
    parser.add_argument("--start", type=date.fromisoformat, default=date(2021, 10, 1))
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 1, 1))
    parser.add_argument("--liquidation-window", nargs=2, type=date.fromisoformat)
    parser.add_argument(
        "--skip-volume-reconciliation",
        action="store_true",
        help="Skip reading the volume-flow view",
    )
    parser.add_argument(
        "--verify-parquet",
        action="store_true",
        help="Hash Parquet files in the selected archive window",
    )
    args = parser.parse_args()
    if not (args.start < args.end and args.start.day == args.end.day == 1):
        parser.error(
            "start and end must be ordered month boundaries, with an exclusive end"
        )
    if (
        args.liquidation_window
        and args.liquidation_window[0] >= args.liquidation_window[1]
    ):
        parser.error("liquidation window must be ordered")
    with duckdb.connect(str(args.root / "history.duckdb"), read_only=True) as db:
        result = audit(
            db,
            args.start,
            args.end,
            args.liquidation_window,
            parquet_root=args.root / "parquet" if args.verify_parquet else None,
            reconcile_volume=not args.skip_volume_reconciliation,
        )
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
