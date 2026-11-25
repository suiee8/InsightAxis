"""Report import coverage, data-integrity counts, and aggregate-trade volume reconciliation."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from datetime import date
from itertools import groupby
from pathlib import Path

import duckdb
from binance_import import CORE, DATASETS, FORMAT, OTHER, epoch_ms, partitions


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
) -> dict:
    receipts = {
        key: (status, json.loads(report))
        for key, status, report in db.execute(
            "SELECT key, status, report FROM archives WHERE format = ?", [FORMAT]
        ).fetchall()
    }
    plan = partitions(start, end, CORE + OTHER, ("spot", "um"), DATASETS, liquidation)
    coverage = []
    for group, requested in groupby(
        plan, lambda p: (p.symbol, p.market, p.dataset, p.interval)
    ):
        totals: Counter = Counter()
        flags: Counter = Counter()
        unavailable = []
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
            if previous is not None:
                flags.update(boundary_flags(previous, report, partition.dataset))
            previous = report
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
            }
        )
    reconciliation = []
    if db.execute(
        "SELECT 1 FROM duckdb_views() WHERE view_name = 'volume_flow'"
    ).fetchone():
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
    return {
        "window_utc": [str(start), str(end)],
        "liquidation_window_utc": list(map(str, liquidation)) if liquidation else None,
        "coverage": coverage,
        "volume_reconciliation": reconciliation,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/evidence"))
    parser.add_argument("--start", type=date.fromisoformat, default=date(2021, 10, 1))
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 1, 1))
    parser.add_argument("--liquidation-window", nargs=2, type=date.fromisoformat)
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
        result = audit(db, args.start, args.end, args.liquidation_window)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
