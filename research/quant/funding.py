"""Receipt-checked Binance USD-M funding. No imputed rates or silently missing events."""

import csv
import hashlib
import io
import json
import zipfile
from datetime import UTC, datetime

import duckdb
import numpy as np
import pandas as pd

from .data import MS

START = 1577836800000
STOP = 1740787200000
PERIOD = 2 * MS["4h"]
DIRECT = 1698796800000  # November 1, 2023 UTC
SYMBOLS = ("BTCUSDT", "ETHUSDT")


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def recover(symbol, day, cache):
    """Public daily file for a missing monthly mark. No archive extraction to disk."""
    from urllib.request import urlopen

    if symbol not in SYMBOLS or not START <= day < STOP:
        raise ValueError("out of range")
    date = datetime.fromtimestamp(day / 1000, UTC).date().isoformat()
    name = f"{symbol}-5m-{date}.zip"
    url = f"https://data.binance.vision/data/futures/um/daily/markPriceKlines/{symbol}/5m/{name}"
    cache.mkdir(parents=True, exist_ok=True)

    def read(suffix):
        path = cache / (name + suffix)
        if path.is_file():
            return path.read_bytes()
        with urlopen(url + suffix, timeout=30) as response:  # noqa: S310 - fixed HTTPS origin and symbols
            return response.read()

    raw, checksum = read(""), read(".CHECKSUM")
    if checksum.decode().split() != [digest(raw), name]:
        raise ValueError("unverified mark archive")
    values = {}
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if len(z.infolist()) != 1 or z.infolist()[0].file_size > 2_000_000:
            raise ValueError("unexpected mark archive")
        for row in csv.reader(io.StringIO(z.read(z.namelist()[0]).decode())):
            if row[0] == "open_time":
                continue
            ts = int(row[0])
            if not day <= ts < day + MS["1d"] or ts in values:
                raise ValueError("invalid daily timestamp")
            values[ts] = float(row[1])
    (cache / name).write_bytes(raw)
    (cache / (name + ".CHECKSUM")).write_bytes(checksum)
    return values, dict(url=url, sha256=digest(raw))


def settlements(root, symbol, cache):
    if symbol not in SYMBOLS:
        raise ValueError("unknown contract")
    phase = root / "quant-research"
    folder = phase / "phase23/fundingRate/um" / symbol / "none"
    events = []
    for file in sorted(folder.glob("*/*/marks.json")):
        if not "2020-01-01" <= file.parts[-3] < "2025-03-01":
            continue
        receipt = json.loads(file.read_text(encoding="utf8"))
        if digest(receipt["raw"].encode()) != receipt["sha256"]:
            raise ValueError("invalid funding receipt")
        for item in json.loads(receipt["raw"]):
            if item["symbol"] != symbol:
                raise ValueError("mixed contracts")
            ts = int(item["fundingTime"])
            events.append((ts, float(item["fundingRate"]), float(item["markPrice"] or 0)))
    t = pd.DataFrame(events, columns=["time", "rate", "mark"])
    slots = np.arange(START, STOP, PERIOD)
    if len(t) != len(slots) or not t.time.between(slots, slots + 1000).all():
        raise ValueError("missing, duplicated or off-clock funding event")
    t["slot"] = slots
    with duckdb.connect() as db:
        native = db.execute(
            """SELECT ts,rate FROM read_parquet(?) WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts""",
            [str(folder / "*/*/*.parquet"), symbol, START, STOP],
        ).df()
        prices = db.execute(
            """SELECT DISTINCT ts,o FROM read_parquet(?) WHERE symbol=? AND ts>=? AND ts<?
               AND ts%28800000=0 ORDER BY ts""",
            [str(phase / "phase24/markPriceKlines/um" / symbol / "5m/*/*/*.parquet"), symbol, START, STOP],
        ).df()
    if not (np.array_equal(t.time, native.ts) and np.array_equal(t.rate, native.rate)):
        raise ValueError("funding time or rate mismatch between API and archive")
    if prices.ts.duplicated().any():
        raise ValueError("conflicting mark prices")
    marks = dict(zip(prices.ts, prices.o, strict=True))
    repaired = []
    for day in sorted({int(s // MS["1d"] * MS["1d"]) for s in slots if s not in marks}):
        daily, source = recover(symbol, day, cache)
        repaired.append(source)
        for ts, price in daily.items():
            if ts in marks and marks[ts] != price:
                raise ValueError("daily mark conflicts with monthly archive")
            marks[ts] = price
    t["direct"] = t.mark > 0
    candle = t.slot.map(marks)
    if candle.isna().any() or not t.loc[t.slot >= DIRECT, "direct"].all():
        raise ValueError("missing funding mark")
    errors = abs(candle[t.direct] / t.loc[t.direct, "mark"] - 1) * 10000
    t["mark"] = t.mark.where(t.direct, candle)
    if not np.isfinite(t[["mark", "rate"]]).all().all() or t.mark.min() <= 0:
        raise ValueError("invalid settlement")
    audit = dict(
        events=len(t),
        direct=int(t.direct.sum()),
        reconstructed=int((~t.direct).sum()),
        mark_check_median_bps=float(errors.median()),
        mark_check_max_bps=float(errors.max()),
        repaired=repaired,
        sha256=digest(t.to_csv(index=False, lineterminator="\n").encode()),
    )
    return t, audit
