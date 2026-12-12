"""Verify public instrument archives and report continuous coverage by study interval."""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
from datetime import UTC, date, datetime, timedelta
from itertools import pairwise
from pathlib import Path
from urllib.error import HTTPError
from zipfile import ZipFile

from calibration_data import BASE, MARKETS, digest, get

ROOT = Path("data/quant-research")
BUDGET = 1536 * 1024**2
DAY = 86_400_000
INTERVALS = {"1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
             "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000, "12h": 43_200_000,
             "1d": DAY}


def epoch(day: date) -> int:
    return int(datetime.combine(day, datetime.min.time(), tzinfo=UTC).timestamp()) * 1000


def periods(symbol: str, until: date):
    _, start, _ = MARKETS[symbol]
    excluded = date(2025, 3, 1)
    allowed = ([(start, excluded)] if start < excluded else []) + [(date(2026, 11, 1), until)]
    for beginning, end in allowed:
        end = min(end, until)
        cursor = beginning
        while cursor < end:
            next_month = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
            if next_month <= end:
                yield "monthly", cursor.isoformat()[:7], cursor, next_month
                cursor = next_month
            else:
                yield "daily", cursor.isoformat(), cursor, cursor + timedelta(days=1)
                cursor += timedelta(days=1)


def load(symbol: str, interval: str, period: tuple, *, download: bool = True) -> tuple[str, list, int]:
    cadence, label, start, end = period
    group = MARKETS[symbol][0]
    name = f"{symbol}-{interval}-{label}.zip"
    path = ROOT / "archives" / name
    checksum = path.with_suffix(".zip.CHECKSUM")
    if path.exists() and checksum.exists():
        raw, expected = path.read_bytes(), checksum.read_bytes()
    elif download:
        url = f"{BASE}/{group}/{cadence}/klines/{symbol}/{interval}/{name}"
        expected, raw = get(f"{url}.CHECKSUM"), get(url)
        if len(raw) + len(expected) + sum(p.stat().st_size for p in path.parent.glob("*")) > BUDGET:
            raise OverflowError("Research archive storage budget reached.")
    else:
        raise FileNotFoundError(name)
    sha = digest(raw)
    if expected.decode("ascii").split() not in ([sha, name], [sha, f"*{name}"]):
        raise ValueError(f"Checksum mismatch for {name}")
    times = INTERVALS[interval]
    lower, upper = epoch(start), epoch(end)
    rows = {}
    duplicates = set()
    rejected = 0
    with ZipFile(io.BytesIO(raw)) as archive:
        csv_name = name.removesuffix(".zip") + ".csv"
        if archive.namelist() != [csv_name]:
            raise ValueError(f"Unexpected archive entries in {name}")
        with archive.open(csv_name) as stream:
            for i, row in enumerate(csv.reader(io.TextIOWrapper(stream, encoding="utf-8-sig"))):
                if i == 0 and row[0].strip().lower() in {"open_time", "opentime"}:
                    continue
                stamp = int(row[0])
                stamp = stamp // 1000 if stamp >= 10**14 else stamp
                o, h, low, c, volume = map(float, row[1:6])
                taker = float(row[9])
                if (not lower <= stamp < upper or stamp % times
                        or not all(math.isfinite(x) for x in (o, h, low, c, volume, taker))
                        or not (0 < low <= min(o, c) <= max(o, c) <= h and 0 <= taker <= volume + 1e-8)):
                    rejected += 1
                    continue
                if stamp in rows:
                    duplicates.add(stamp)
                    rejected += 1
                rows[stamp] = (stamp, o, h, low, c, volume, taker)
    for stamp in duplicates:
        del rows[stamp]
        rejected += 1
    if not rows:
        raise ValueError(f"Empty file {name}")
    if download and (not path.exists() or not checksum.exists()):
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".part")
        temp.write_bytes(raw)
        temp.replace(path)
        checksum.write_bytes(expected)
    return sha, [rows[t] for t in sorted(rows)], rejected


def aggregate(rows: list, source: int, target: int):
    if source == target:
        yield from rows
        return
    n = target // source
    for i, first in enumerate(rows):
        if first[0] % target or i + n > len(rows):
            continue
        chunk = rows[i:i + n]
        if chunk[-1][0] != first[0] + target - source:
            continue
        yield (first[0], first[1], max(row[2] for row in chunk), min(row[3] for row in chunk),
               chunk[-1][4], sum(row[5] for row in chunk), sum(row[6] for row in chunk))


def coverage_counts(rows: list, source: int) -> dict[str, int]:
    runs = []
    start = rows[0][0]
    for left, right in pairwise(rows):
        if right[0] != left[0] + source:
            runs.append((start, left[0] + source))
            start = right[0]
    runs.append((start, rows[-1][0] + source))
    return {tf: sum(max(0, end // ms - (start + ms - 1) // ms) for start, end in runs)
            for tf, ms in INTERVALS.items() if ms >= source and ms % source == 0}


def update(symbols: list[str], until: date, recent: int | None, interval: str) -> dict:
    report: dict = {}
    for symbol in symbols:
        tasks = list(periods(symbol, until))
        if recent:
            months = [p for p in tasks if p[0] == "monthly"][-recent:]
            tasks = months + [p for p in tasks if p[0] == "daily"]
        receipts, gaps = [], []
        for period in tasks:
            try:
                sha, rows, rejected = load(symbol, interval, period)
            except HTTPError as error:
                if error.code != 404:
                    raise
                gaps.append(period[1])
                continue
            except OverflowError:
                gaps.append("storage_limit")
                break
            counts = coverage_counts(rows, INTERVALS[interval])
            receipts.append({"period": period[1], "sha256": sha, "first": rows[0][0], "last": rows[-1][0],
                             "counts": counts, "rejected_rows": rejected,
                             "missing_source_bars": ((epoch(period[3]) - epoch(period[2])) // INTERVALS[interval]) - len(rows)})
        report[symbol] = {"receipts": receipts, "unavailable": gaps}
    ROOT.mkdir(parents=True, exist_ok=True)
    path = ROOT / f"coverage-{interval}.json"
    path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interval", choices=("1m", "15m"), default="1m")
    parser.add_argument("--recent-months", type=int)
    parser.add_argument("--until", type=date.fromisoformat, default=datetime.now(UTC).date())
    parser.add_argument("--markets", nargs="+", choices=MARKETS, default=list(MARKETS))
    args = parser.parse_args()
    report = update(args.markets, min(args.until, datetime.now(UTC).date()), args.recent_months, args.interval)
    print(json.dumps({symbol: {"verified_archives": len(info["receipts"]), "unavailable": len(info["unavailable"])}
                      for symbol, info in report.items()}))
