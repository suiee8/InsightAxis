"""Load one year at a time. Keep the quote feeds and exchange contracts separate."""

import io
import json
from datetime import date
from functools import lru_cache

import numpy as np
from confidence_data import NEW
from confidence_data import source as exchange
from dukascopy_history import METALS
from expanded_history import CRYPTO, MINUTE, OUT, cached, digest, manifest, periods
from expanded_replay import BENCH, aggregate, verified_index
from quant_archive import DAY, INTERVALS, epoch

RECENT = "recent"
TF = ("15m", "1h", "4h")
STARTS = {"oanda": 2006, "dukascopy": 2016, "binance": 2017, RECENT: 2026}


def years(feed):
    return range(
        STARTS[feed],
        {"oanda": 2016, "dukascopy": 2026, "binance": 2026, RECENT: 2027}[feed],
    )


@lru_cache(maxsize=6)
def indices(feed, symbol):
    if feed == "binance":
        index = verified_index()
        return index, json.loads((BENCH / f"{symbol}-verified.json").read_bytes())
    files = manifest(feed, symbol)
    keys = [f"{symbol}-{a:%Y-%m}" for a, _ in periods(feed, symbol)]
    index = dict(zip(keys, [files[k] for k in sorted(files)], strict=True))
    return index, None


def minute_data(feed, symbol, begin, end):
    if end > date(2025, 3, 1) or not begin < end:
        raise ValueError("Ineligible time range")
    index, native = indices(feed, symbol)
    parts = []
    for a, b in periods(feed, symbol):
        if b <= begin or a >= end:
            continue
        key = f"{symbol}-{a:%Y-%m}"
        if native is None:
            rows, _ = cached(feed, symbol, a, index[key])
        else:
            raw = (BENCH / (key + ".npz")).read_bytes()
            if digest(raw) != native[key]["sha256"]:
                raise ValueError("Changed reconciled candles")
            with np.load(io.BytesIO(raw), allow_pickle=False) as data:
                rows = data["bars"]
            if len(rows) != native[key]["accepted"] * 15:
                raise ValueError("Wrong spot month")
        if a < begin or b > end:
            rows = rows[(rows[:, 0] >= epoch(begin)) & (rows[:, 0] < epoch(end))]
        parts.append(rows)
    return np.vstack(parts)


def inputs(feed, symbol, year):
    if year not in years(feed) or symbol not in (
        METALS
        if feed in ("dukascopy", "oanda")
        else CRYPTO + METALS
        if feed == RECENT
        else CRYPTO
    ):
        raise ValueError("Wrong instrument or year")
    if feed == RECENT:
        bars, meta = exchange(
            symbol + "T" if symbol in METALS else symbol, NEW, include_minutes=True
        )
        return bars["1m"], bars, np.asarray(meta["funding"], dtype=float).reshape(-1, 3)
    # Leading observations warm indicators. Trailing ones can only settle past labels.
    end = min(
        date(year + 1, 2, 1), date(2016, 1, 1) if feed == "oanda" else date(2025, 3, 1)
    )
    a = minute_data(feed, symbol, date(year - 1, 11, 1), end)
    if np.any(np.diff(a[:, 0]) < MINUTE):
        raise ValueError("Minute overlap")
    return (
        a,
        {tf: aggregate(a, INTERVALS[tf], complete=feed == "binance") for tf in TF},
        np.empty((0, 3)),
    )


def check_overlap(symbol):
    # Match exactly the same minute, no as-of forward filling across broker closures.
    by_year = []
    for year in range(2016, 2026):
        begin = date(year, 1, 1)
        end = min(date(year + 1, 1, 1), date(2025, 3, 1))
        feeds = [minute_data(src, symbol, begin, end) for src in ("dukascopy", "oanda")]
        left, right = feeds
        common, i, j = np.intersect1d(
            left[:, 0], right[:, 0], assume_unique=True, return_indices=True
        )
        if not len(common):
            raise ValueError("No overlapping quotes")
        ratio = 10000 * np.abs(np.log(left[i, 4] / right[j, 4]))
        # Same-hour close-to-close changes require both timestamps, even in sparse quotes.
        hour_end = np.flatnonzero(common % 3600000 == 3540000)
        mask = np.diff(common[hour_end]) == 3600000
        changes = [
            np.diff(np.log(x[loc[hour_end], 4]))[mask]
            for x, loc in zip(feeds, [i, j], strict=True)
        ]
        corr = float(np.corrcoef(*changes)[0, 1])
        by_year.append(
            {
                "symbol": symbol,
                "year": year,
                "matched_minutes": len(common),
                "dukascopy_minutes": len(left),
                "oanda_minutes": len(right),
                "median_abs_bp": float(np.median(ratio)),
                "p99_abs_bp": float(np.quantile(ratio, 0.99)),
                "hours": int(mask.sum()),
                "return_correlation": corr,
            }
        )
    (OUT / f"overlap-{symbol}.json").write_text(
        json.dumps(by_year, indent=2, allow_nan=False)
    )
    return by_year


def shifts(data, n):
    return np.r_[np.full(n, np.nan), data[: len(data) - n]]


def features(rows, step, metal):
    """No knowledge of a later fill or outcome. Finite windows allow exact prefix audits."""
    import talib

    t, o, h, low, c, v, buy = rows.T
    if len(rows) < 100:
        raise ValueError("More warm-up needed")

    def ma(x, count):
        return talib.SMA(np.ascontiguousarray(x), timeperiod=count)

    prev = shifts(c, 1)
    delta = c - prev
    tr = np.maximum(prev, h) - np.minimum(prev, low)
    atr = ma(tr, 14)
    safe = np.maximum(1e-12, atr)
    mean24 = ma(c, 24)
    mean96 = ma(c, 96)
    top = shifts(talib.MAX(h, timeperiod=20), 1)
    bottom = shifts(talib.MIN(low, timeperiod=20), 1)
    balance = ma(delta, 14) / np.maximum(1e-12, ma(abs(delta), 14))
    efficiency = (c - shifts(c, 24)) / np.maximum(1e-12, 24 * ma(abs(delta), 24))
    trend = (mean24 - mean96) / safe
    distance = (c - mean24) / safe
    phase = ((t + step) % DAY) * (2 * np.pi / DAY)
    x = [
        *[
            (c - shifts(c, lag)) / (safe * np.sqrt(lag))
            for lag in (1, 3, 6, 12, 24, 48, 96)
        ],
        np.log(np.maximum(safe / c, 1e-10)),
        (h - low) / safe,
        (c - o) / safe,
        (c - low) / np.maximum(1e-12, h - low),
        atr / np.maximum(1e-12, ma(tr, 72)),
        trend,
        distance,
        (c - top) / safe,
        (c - bottom) / safe,
        balance,
        efficiency,
        np.sin(phase),
        np.cos(phase),
        np.sin(phase * 2),
        np.cos(phase * 2),
    ]
    if not metal:
        x.extend(
            [
                np.log1p(v / np.maximum(1e-12, ma(v, 24))),
                2 * ma(buy, 6) / np.maximum(1e-12, ma(v, 6)) - 1,
            ]
        )
    matrix = np.column_stack(x)
    good = np.isfinite(matrix).all(axis=1) & (atr > 0)
    if metal:
        # Trading sessions have scheduled breaks. A long outage still resets history.
        reset = np.r_[True, np.diff(t) > 4 * DAY]
        good &= t - shifts(t, 96) <= 96 * step * 2 + 4 * DAY
    else:
        reset = np.r_[True, np.diff(t) != step]
    index = np.arange(len(t))
    good &= index - np.maximum.accumulate(np.where(reset, index, 0)) >= 96
    trending = (
        (abs(trend) > 0.5)
        & (np.sign(trend) == np.sign(distance))
        & (abs(efficiency) > 0.18)
    )
    rules = np.column_stack(
        [
            np.where(
                (c > top) & (trend > 0), 1, np.where((c < bottom) & (trend < 0), -1, 0)
            ),
            np.where(trending, np.sign(trend), 0),
            np.where(
                (trend > 0.5) & (distance < 0) & (delta > 0),
                1,
                np.where((trend < -0.5) & (distance > 0) & (delta < 0), -1, 0),
            ),
            np.where(
                (balance < -0.4) & (distance < -1),
                1,
                np.where((balance > 0.4) & (distance > 1), -1, 0),
            ),
        ]
    )
    if not metal:
        rules[rules < 0] = 0
    return good, matrix, atr, rules


if __name__ == "__main__":
    for market in METALS:
        print(market, check_overlap(market), flush=True)
