"""Recheck incomplete eligible sessions in an isolated archive. No score or trial writes."""

import csv
import hashlib
import io
import json
import math
from datetime import UTC, datetime
from pathlib import Path
from zipfile import ZipFile

from perp_archive import request
from phase25_data import (
    DAY,
    END,
    INTERVALS,
    MS,
    ROOT,
    START,
    SYMBOLS,
    aggregate,
    epoch_ms,
    matches,
)
from stop_replay import load


def fetch(symbol, day, tf):
    if (
        symbol not in SYMBOLS
        or not START <= day < END
        or tf not in ("metrics", "1m", "3m", "5m")
    ):
        raise ValueError("Outside registered development archive")
    item = f"{symbol}-{tf}-{day}.zip"
    prefix = "metrics/" + symbol if tf == "metrics" else f"klines/{symbol}/{tf}"
    url = "https://data.binance.vision/data/futures/um/daily/" + prefix + "/" + item
    folder = ROOT / "recheck"
    folder.mkdir(exist_ok=True)
    cache = folder / item
    receipt = cache.with_suffix(".sha256")
    if not receipt.exists():
        expected, filename = request(url + ".CHECKSUM").decode("ascii").split()
        if filename.lstrip("*") != item:
            raise ValueError("Wrong object")
        raw = request(url)
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError("Invalid download")
        cache.write_bytes(raw)
        receipt.write_text(expected)
    raw = cache.read_bytes()
    checksum = receipt.read_text()
    if hashlib.sha256(raw).hexdigest() != checksum:
        raise ValueError("Receipt corruption")
    with ZipFile(io.BytesIO(raw)) as z:
        if (
            z.namelist() != [item[:-4] + ".csv"]
            or z.infolist()[0].file_size > 8 * 1024**2
        ):
            raise ValueError("Invalid member")
        rows = list(csv.reader(io.StringIO(z.read(z.namelist()[0]).decode())))
    return rows[1:], checksum


def metrics(symbol, day):
    rows, checksum = fetch(symbol, day, "metrics")
    times = []
    zero = []
    malformed = 0
    for row in rows:
        stamp = int(
            datetime.strptime(row[0], "%Y-%m-%d %H:%M:%S")
            .replace(tzinfo=UTC)
            .timestamp()
            * 1000
        )
        times.append(stamp)
        if row[1] != symbol or not all(
            math.isfinite(float(v)) and float(v) >= 0 for v in row[2:4]
        ):
            malformed += 1
        if float(row[2]) == 0 or float(row[3]) == 0:
            zero.append(row[0])
    aligned = times == list(range(epoch_ms(day), epoch_ms(day + DAY), 300000))
    return {
        "symbol": symbol,
        "day": str(day),
        "sha256": checksum,
        "rows": len(rows),
        "zero": zero,
        "aligned": aligned,
        "unique": len(set(times)),
        "backward_steps": sum(t < times[i - 1] for i, t in enumerate(times) if i),
        "malformed": malformed,
        "staged": aligned and not malformed and not zero,
    }


def silver(day):
    series = {}
    hashes = {}
    for tf in ("1m", "3m", "5m"):
        raw, hashes[tf] = fetch("XAGUSDT", day, tf)
        step = INTERVALS[tf]
        rows = [(int(r[0]), *map(float, (*r[1:6], r[9]))) for r in raw]
        if [r[0] for r in rows] != list(
            range(epoch_ms(day), epoch_ms(day + DAY), step)
        ):
            raise ValueError("Incomplete native interval")
        series[tf] = rows
    conflicts = {}
    for tf in ("3m", "5m"):
        rolled = list(aggregate(series["1m"], 60000, INTERVALS[tf]))
        conflicts[tf] = [
            int(a[0])
            for a, b in zip(rolled, series[tf], strict=True)
            if not matches([a], [b])
        ]
    return {"day": str(day), "hashes": hashes, "conflicts": conflicts}


def main():
    results = []
    for symbol in SYMBOLS:
        _, previous = load(symbol + "-" + str(START))
        stamps = set(previous["oi"][:, 0])
        for i in range((END - START).days):
            day = START + i * DAY
            t = epoch_ms(day)
            if not all(u in stamps for u in range(t, t + MS, 300000)):
                row = metrics(symbol, day)
                results.append(row)
                print(symbol, day, row["staged"], flush=True)
    checks = [silver(START + i * DAY) for i in (7, 28, 35, 41)]

    Path("docs/perp-gap-checks.json").write_bytes(
        (json.dumps({"metrics": results, "silver": checks}, indent=2) + "\n").encode()
    )


if __name__ == "__main__":
    main()
