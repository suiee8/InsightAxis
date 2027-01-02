"""Read the continuous Binance USD-M tape for the frozen comparison."""

import gzip
import json

import duckdb
import numpy as np
import pandas as pd

from .data import FIELDS, MS, archive, validate
from .funding import PERIOD, START, digest

NOV = 1793491200000
DAILY = 1797033600000
STEP = MS["4h"]


def checked_response(path, daily=False):
    receipt = json.loads(path.with_suffix(".receipt").read_text(encoding="utf8"))
    raw = gzip.decompress(path.read_bytes())
    if daily:
        expected = receipt["data"]["sha"]
    else:
        if receipt["status"] != 200:
            raise ValueError("funding request failed")
        expected = receipt["sha256"]
    if digest(raw) != expected:
        raise ValueError("receipt mismatch")
    return json.loads(raw)


def load_tape(root, symbol, lock):
    start, stop = lock["start"], lock["limit"]
    p23, p24 = root / "phase23", root / "phase24"
    prefix = archive(p23 / "klines/um", symbol, "4h", START, start)
    if digest(prefix.to_numpy(dtype="<f8").tobytes()) != lock["warmup_hashes"][symbol]:
        raise ValueError("changed development history")
    middle = archive(p24 / "klines/um", symbol, "4h", start, NOV)
    late = archive(p23 / "klines/um", symbol, "4h", NOV, DAILY)
    payouts = []
    folder = p24 / "rest" / symbol / "fundingRate/none"
    for path in sorted(folder.glob("*.json.gz")):
        left, right = map(int, path.name.split(".")[0].split("-"))
        if not start <= left < right <= DAILY:
            continue
        for event in checked_response(path):
            if event["symbol"] != symbol or not left <= event["fundingTime"] < right:
                raise ValueError("misfiled settlement")
            payouts.append((event["fundingTime"], float(event["fundingRate"]), float(event["markPrice"])))
    # Verify the overlapping published archive rates independently.
    verified = 0
    with duckdb.connect() as db:
        for directory, lo, hi in ((p24, start, NOV), (p23, NOV, 1796083200000)):
            path = directory / "fundingRate/um" / symbol / "none/*/*/*.parquet"
            native = db.execute(
                """SELECT ts,rate FROM read_parquet(?)
                    WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts""",
                [str(path), symbol, lo, hi],
            ).fetchall()
            if native != [(t, r) for t, r, _ in payouts if lo <= t < hi]:
                raise ValueError("funding rate or timestamp mismatch")
            verified += len(native)
    tail = []
    for day in pd.date_range(pd.Timestamp(DAILY, unit="ms"), pd.Timestamp(stop, unit="ms"), inclusive="left"):
        stamp = day.date().isoformat()
        doc = checked_response(root / "phase28/daily" / symbol / (stamp + ".json.gz"), daily=True)
        if doc["day"] != stamp or doc["symbol"] != symbol or "4h" in doc["gaps"]:
            raise ValueError("invalid daily packet")
        tail.extend([[r[0] + STEP, *r[1:6]] for r in doc["bars"]["4h"]])
        payouts.extend(doc["events"])
    last = pd.DataFrame(tail, columns=["close_time", *FIELDS])
    x = validate(pd.concat([prefix, middle, late, last], ignore_index=True), STEP)
    if x.close_time.iat[-1] != stop or len(x) != (stop - START) // STEP:
        raise ValueError("incomplete price grid")
    events = pd.DataFrame(payouts, columns=["time", "rate", "mark"])
    slots = np.arange(start, stop, PERIOD)
    if len(events) != len(slots) or not events.time.between(slots, slots + 1000).all():
        raise ValueError("missing, off-grid or duplicated funding")
    if not np.isfinite(events.to_numpy()).all() or not (events.mark > 0).all():
        raise ValueError("direct mark required")
    events["slot"], events["direct"] = slots, True
    audit = dict(
        bars=len(x) - len(prefix),
        events=len(events),
        rates_crosschecked=verified,
        max_settlement_delay_ms=int((events.time - slots).max()),
        candle_sha256=digest(x.iloc[len(prefix) :].to_numpy(dtype="<f8").tobytes()),
        funding_sha256=digest(events[["time", "rate", "mark"]].to_numpy(dtype="<f8").tobytes()),
    )
    return x, events, audit
