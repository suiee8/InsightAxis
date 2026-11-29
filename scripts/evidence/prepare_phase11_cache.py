"""Materialize metadata and stored Parquet from the previously verified Phase 10 cloud scan."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from datetime import date
from pathlib import Path

import duckdb


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scan-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("the output must be a new directory")
    scan = [
        json.loads(line)
        for line in (args.scan_root / "source-scan.jsonl").read_text().splitlines()
    ]
    end = date(2025, 3, 1)
    rows = []
    args.output.mkdir(parents=True)
    for row in scan:
        dataset, market, symbol, timeframe, month = row["key"].split("/")
        if dataset != "klines" or row["status"] != "verified":
            continue
        start = date.fromisoformat(month)
        next_month = date(start.year + (start.month == 12), start.month % 12 + 1, 1)
        if next_month > end:
            continue
        original = args.scan_root / "fresh-archives" / row["key"] / "parquet"
        dest = args.output / "parquet" / row["key"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(original, dest)
        hashes = {
            file.name: hashlib.sha256(file.read_bytes()).hexdigest()
            for file in dest.glob("*.parquet")
        }
        # Source verification is the previous scan's receipt; no ZIP import occurs here.
        report = row | {
            "verified": True,
            "source_sha256": row["sha256"],
            "parquet_sha256": hashes,
        }
        rows.append(
            (
                row["key"],
                2,
                symbol,
                market,
                dataset,
                timeframe,
                start,
                next_month,
                "imported",
                json.dumps(report),
            )
        )
    with duckdb.connect(str(args.output / "history.duckdb")) as db:
        db.execute("""CREATE TABLE archives (
            key VARCHAR PRIMARY KEY, format INTEGER, symbol VARCHAR, market VARCHAR, dataset VARCHAR,
            timeframe VARCHAR, date_start DATE, date_end DATE, status VARCHAR, report JSON)""")
        db.executemany("INSERT INTO archives VALUES (?,?,?,?,?,?,?,?,?,?)", rows)
    print(
        f"Copied {len(rows)} previously verified candle partitions into {args.output}"
    )


if __name__ == "__main__":
    main()
