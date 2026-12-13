"""Receipt checked Phase 25 data. Only complete, post-exclusion UTC sessions."""

import importlib.util
from datetime import UTC, date, datetime
from pathlib import Path

import ma1_rest
import numpy as np
from perp_archive import DAY, DENY, SYMBOLS, Partition, epoch_ms
from perp_coverage import fingerprint
from quant_archive import INTERVALS, aggregate
from safe_context import MS, funding, valid_day

ROOT = Path("data/quant-research/phase25")
START = DENY[1]
END = date(2026, 12, 13)
EXTRA = ("1m", "3m", "30m", "2h", "6h", "12h")
LIMIT = 512 * 1024**2
spec = importlib.util.spec_from_file_location("phase25_rest", ma1_rest.__file__)
rest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rest)
rest.ROOT = ROOT


def guard(symbol, tf, start, end):
    today = datetime.now(UTC).date()
    if (
        symbol not in SYMBOLS
        or tf not in INTERVALS
        or not START <= start < end <= today
    ):
        raise ValueError("Outside approved Phase 25 scope")
    rest.END = today


def capacity():
    if (
        sum(x.stat().st_size for x in ROOT.rglob("*") if x.is_file())
        >= LIMIT - 4 * 1024**2
    ):
        raise ValueError("Checkpoint at Phase 25 storage reserve")


def candles(s, tf, start, end, log):
    guard(s, tf, start, end)
    capacity()
    rows, receipts = rest.candles(Partition(s, "um", "klines", tf, start, end))
    log.extend((r["url"], r["sha256"]) for r in receipts)
    if (
        not rows
        or rows[0][0] != epoch_ms(start)
        or len(rows) != (end - start).days * MS // INTERVALS[tf]
    ):
        raise ValueError(f"Incomplete {s} {tf} {start}")
    return rows


def matches(left, right):
    a, b = np.asarray(left), np.asarray(right)
    return bool(
        len(a)
        and a.shape == b.shape
        and np.array_equal(a[:, :5], b[:, :5])
        and np.allclose(a[:, 5:], b[:, 5:], rtol=1e-10, atol=1e-8)
    )


def context(s, start, end, log):
    guard(s, "5m", start, end)
    capacity()
    lo, hi = epoch_ms(start), epoch_ms(end)
    records, r = rest.raw(s, "fundingRate", "none", lo, hi)
    log.append((r["url"], r["sha256"]))
    events = funding(records, s, lo, hi, None)
    oi = []
    from stop_replay import load

    if start == START and end == END:
        meta, previous = load(s + "-" + str(START))
        log.append(("prior", meta["hashes"]["oi"]))
        archived = dict(previous["oi"])
    else:
        archived = {}
    for offset in range((end - start).days):
        t = lo + offset * MS
        records, r = rest.raw(s, "openInterestHist", "5m", t, t + MS)
        log.append((r["url"], r["sha256"]))
        values = [
            (int(x["timestamp"]), float(x["sumOpenInterest"]))
            for x in records
            if x["symbol"] == s
        ]
        if len(records) == len(values) and valid_day(values, t):
            oi.extend(values)
        elif all(u in archived for u in range(t, t + MS, 300000)):
            oi.extend((u, archived[u]) for u in range(t, t + MS, 300000))
    return {
        "events": np.array(events).reshape(-1, 3),
        "ranges": [[lo, hi]] if events else [],
        "oi_days": len(oi) // 288,
    }


def acquire(s, start=START, end=END):
    guard(s, "1m", start, end)
    log = []
    series = {}
    for tf in ("1m", "5m", "3m", "30m", "2h", "6h", "12h", "15m", "1h", "4h", "1d"):
        series[tf] = candles(s, tf, start, end, log)
        print(s, tf, len(series[tf]), flush=True)
    # Alternate independent request boundaries. Keep both sets of receipts.
    for i in range((end - start).days):
        day = start + i * DAY
        native = candles(s, "1m", day, day + DAY, log)
        if i == 0 or start + DAY == end:
            lo = epoch_ms(day)
            # Avoid identical pagination on the first day of the range.
            check, r = rest.raw(s, "klines", "1m", lo, lo + 720 * 60000)
            check2, r2 = rest.raw(s, "klines", "1m", lo + 720 * 60000, lo + MS)
            log.extend((x["url"], x["sha256"]) for x in (r, r2))
            observed = [
                (int(x[0]), *map(float, (*x[1:6], x[9]))) for x in check + check2
            ]
            if not matches(observed, native):
                raise ValueError("Minute receipt conflict")
        if not matches(series["1m"][1440 * i : 1440 * (i + 1)], native):
            raise ValueError("Conflicting minute responses")
    ctx = context(s, start, end, log)
    gaps = {}
    for tf in INTERVALS:
        parent = "1m" if tf in ("5m", "3m") else "5m"
        if tf == "1m":
            continue
        generated = list(aggregate(series[parent], INTERVALS[parent], INTERVALS[tf]))
        n = MS // INTERVALS[tf]
        gaps[tf] = [
            i
            for i in range((end - start).days)
            if not matches(
                generated[i * n : (i + 1) * n], series[tf][i * n : (i + 1) * n]
            )
        ]
    gaps["1m"] = gaps["5m"]
    if start == START and end == END:
        from stop_replay import load

        meta0, previous = load(s + "-" + str(START))
        log.append(("prior", meta0["hashes"]["bars"]))
        for i in range((end - start).days - 1):
            part = slice(i * 288, (i + 1) * 288)
            if (
                not matches(series["5m"][part], previous["bars"][part])
                and i not in gaps["5m"]
            ):
                gaps["5m"].append(i)
    meta = {
        "receipts": fingerprint(log),
        "gaps": gaps,
        "oi_days": ctx["oi_days"],
        "events": len(ctx["events"]),
    }
    print(s, meta, flush=True)
    return series, ctx, meta


if __name__ == "__main__":
    for symbol in SYMBOLS:
        acquire(symbol)
