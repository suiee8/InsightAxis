"""Build isolated, receipt-checked USD-M replay inputs. Run from the repository root."""

import hashlib
import json
import os
from collections import Counter
from dataclasses import replace
from datetime import date
from itertools import pairwise

os.environ.setdefault("POLARS_MAX_THREADS", "1")
import ma1_rest
import numpy as np
from ma1_data import END
from perp_archive import (
    DAY,
    DENY,
    ROOT,
    SYMBOLS,
    TF,
    Partition,
    allow,
    epoch_ms,
    month_after,
    validated,
)
from perp_coverage import fingerprint, read, reconcile

OUT = ROOT.parent / "safe-volatility"
EARLY = date(2024, 2, 1)
STOP = END + DAY
MS = 86400000
STEP = MS // 288


def guard(start, end):
    if not (EARLY <= start < end <= DENY[0] or DENY[1] <= start < end <= STOP):
        raise ValueError("outside replay eras")


def rest(symbol, kind, start, end):
    guard(start, end)
    interval = "5m" if kind == "openInterestHist" else "none"
    lo, hi = epoch_ms(start), epoch_ms(end)
    # Reuse the bounded fallback reader, redirect new receipts to an isolated directory.
    saved = ma1_rest.ROOT, ma1_rest.END
    cached = saved[0] / "rest" / symbol / kind / interval / f"{lo}-{hi}.json.receipt"
    try:
        if not cached.is_file():
            ma1_rest.ROOT = OUT
            ma1_rest.END = STOP
        return ma1_rest.raw(symbol, kind, interval, lo, hi)
    finally:
        ma1_rest.ROOT, ma1_rest.END = saved


def valid_day(values, start):
    return len(values) == 288 and all(
        t == start + i * STEP and np.isfinite(v) and v >= 0
        for i, (t, v) in enumerate(values)
    )


def funding(rows, symbol, lo, hi, native):
    events = [
        (int(x["fundingTime"]), float(x["fundingRate"]), float(x.get("markPrice") or 0))
        for x in rows
        if x["symbol"] == symbol
    ]
    if (
        not events
        or len(events) != len(rows)
        or not np.isfinite(events).all()
        or not lo <= events[0][0] <= lo + 60000
        or not events[-1][0] < hi <= events[-1][0] + 28860000
        or any(not 0 < b[0] - a[0] <= 28860000 for a, b in pairwise(events))
    ):
        return []
    if native is not None and (
        len(events) != len(native)
        or any(
            abs(t - ts) > 60000 or r != rate
            for (t, r, _), (ts, rate) in zip(events, native)
        )
    ):
        return []
    return events


def build(symbol, start, end):
    guard(start, end)
    log, oi, events, ranges, fine = [], [], [], [], []
    stats = Counter()

    def archive(p):
        guard(p.start, p.end)
        allow(p)
        r = validated(p)
        log.append([p.key, r["status"], fingerprint(r)])
        return read(p, r) if r["status"] == "verified" else None

    day = start
    while day < end:
        p = Partition(symbol, "um", "metrics", "none", day, day + DAY)
        allow(p)
        table = archive(p) if day < END else None
        values = table.select("ts", "open_interest").rows() if table is not None else []
        if not valid_day(values, epoch_ms(day)) and (day >= DENY[1] or day == start):
            rows, r = rest(symbol, "openInterestHist", day, day + DAY)
            log.append([r["url"], r["status"], r["sha256"]])
            values = [
                (int(x["timestamp"]), float(x["sumOpenInterest"]))
                for x in rows
                if x["symbol"] == symbol
            ]
            if len(values) != len(rows):
                values = []
            stats["oi_rest_" + str(r["status"])] += 1
        if valid_day(values, epoch_ms(day)):
            oi.extend(values)
        else:
            stats["oi_missing_days"] += 1
        day += DAY
    day = start
    while day < end:
        stop = min(month_after(day), end, END if day < END else end)
        native = None
        if stop == month_after(day):
            p = Partition(symbol, "um", "fundingRate", "none", day, stop)
            table = archive(p)
            if table is None:
                raise ValueError("unverified monthly funding")
            native = table.select("ts", "rate").rows()
        rows, r = rest(symbol, "fundingRate", day, stop)
        log.append([r["url"], r["status"], r["sha256"]])
        lo, hi = epoch_ms(day), epoch_ms(stop)
        chunk = funding(rows, symbol, lo, hi, native)
        if chunk:
            ranges.append([lo, hi])
            events.extend(chunk)
        day = stop
    day = start
    while day < min(end, END):
        stop = (
            month_after(day)
            if day.day == 1 and month_after(day) <= min(end, END)
            else day + DAY
        )
        p = Partition(symbol, "um", "klines", "5m", day, stop)
        rows = archive(p)
        if rows is None:
            raise ValueError(p.key)
        accepted = True
        for tf in TF[1:]:
            native = archive(replace(p, interval=tf))
            if native is None or not reconcile(rows, native, tf):
                accepted = False
                log.append([p.key, tf, "native mismatch"])
        if accepted:
            fine.extend(rows)
        else:
            stats["excluded_days"] += (stop - day).days
        day = stop
    name = symbol + "-" + str(start)
    arrays = {
        "bars": np.asarray(fine),
        "oi": np.asarray(oi).reshape(-1, 2),
        "events": np.asarray(events).reshape(-1, 3),
        "ranges": np.asarray(ranges).reshape(-1, 2),
    }
    meta = {
        "symbol": symbol,
        "start": str(start),
        "end": str(end),
        "price_end": str(min(END, end)),
        "oi_days": len(oi) // 288,
        "events": len(events),
        "marks": sum(x[2] > 0 for x in events),
        "stats": dict(stats),
        "receipts": fingerprint(log),
        "hashes": {
            k: hashlib.sha256(v.tobytes()).hexdigest() for k, v in arrays.items()
        },
    }
    np.savez(OUT / (name + ".npz"), **arrays)
    (OUT / (name + ".json")).write_text(
        json.dumps({"meta": meta, "log": log}, sort_keys=True)
    )
    print(name, meta["oi_days"], meta["events"], meta["marks"], stats, flush=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for s in SYMBOLS:
        build(s, DENY[1], STOP)
    for s in SYMBOLS[:2]:
        build(s, EARLY, DENY[0])
