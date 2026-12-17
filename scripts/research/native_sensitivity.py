"""Stress the historical spot screen with separately published chart intervals."""

import io
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import numpy as np
from expanded_execution import fills
from expanded_history import CRYPTO, MINUTE, OUT, UNTIL, cached, digest, periods
from expanded_inputs import features
from expanded_replay import verified_index
from expanded_scores import account, execute, summary
from quant_archive import INTERVALS, epoch, load

NATIVE = OUT / "native"


def collect(symbol, tf):
    if symbol not in CRYPTO or tf not in ("1h", "4h"):
        raise ValueError("Invalid spot comparison")
    NATIVE.mkdir(exist_ok=True, parents=True)
    source = {}
    parts = []
    for start, end in periods("binance", symbol):
        label = f"{start:%Y-%m}"
        sha, rows, rejected = load(symbol, tf, ("monthly", label, start, end))
        if not rows or len(rows) > 32 * 24:
            raise ValueError("Unexpected archive size")
        parts.append(np.asarray(rows))
        source[label] = {"sha256": sha, "dropped": rejected}
    path = NATIVE / f"{symbol}-{tf}.npz"
    a = np.vstack(parts)
    if np.any(np.diff(a[:, 0]) <= 0) or a[-1, 0] >= epoch(UNTIL):
        raise ValueError("Native coverage drift")
    np.savez_compressed(path, bars=a)
    receipt = {"months": source, "sha256": digest(path.read_bytes())}
    path.with_suffix(".json").write_text(json.dumps(receipt, sort_keys=True))
    print(
        "Native",
        symbol,
        tf,
        len(a),
        sum(r["dropped"] for r in source.values()),
        flush=True,
    )


def raw_year(symbol, year):
    index = verified_index()
    return np.vstack(
        [
            cached("binance", symbol, a, index[f"{symbol}-{a:%Y-%m}"])[0]
            for a, _ in periods("binance", symbol)
            if year == a.year or (a.year == year + 1 and a.month == 1)
        ]
    )


def levels(symbol, tf):
    path = NATIVE / f"{symbol}-{tf}.npz"
    raw = path.read_bytes()
    if digest(raw) != json.loads(path.with_suffix(".json").read_bytes())["sha256"]:
        raise ValueError("Native data changed")
    with np.load(io.BytesIO(raw), allow_pickle=False) as f:
        return f["bars"]


def assess(symbol, tf):
    a = levels(symbol, tf)
    step = INTERVALS[tf]
    horizon = 72 if tf == "1h" else 30
    good, _, atr, _ = features(a, step, False)
    t = a[:, 0].astype(np.int64) + step
    # Perturb one input at a time. Neighbours are diagnostics, never selected.
    variants = [
        (20, 1, 1.0, 0),
        (16, 1, 1.0, 0),
        (24, 1, 1.0, 0),
        (20, 5, 1.0, 0),
        (20, 15, 1.0, 0),
        (20, 1, 0.8, 0),
        (20, 1, 1.2, 0),
        (20, 1, 1.0, 1),
    ]
    portfolios = [account() for _ in variants]
    scores = [[] for _ in variants]
    hold = []
    for year in range(2020, 2026):
        minutes = raw_year(symbol, year)
        in_year = minutes[minutes[:, 0] < epoch(date(year + 1, 1, 1))]
        hold.append([float(in_year[0, 1]), float(in_year[-1, 4])])
        mask = (
            good
            & (t >= epoch(date(year, 1, 1)))
            & (t < epoch(date(year + 1, 1, 1)))
            & (t + horizon * step <= minutes[-1, 0])
        )
        for k, (length, delay, scale, extra) in enumerate(variants):
            # Slower lookback uses exactly the previous length chart bars.
            prior = np.lib.stride_tricks.sliding_window_view(a[:, 2], length).max(
                axis=1
            )
            high = np.r_[np.full(length, np.nan), prior[:-1]]
            ma24 = np.lib.stride_tricks.sliding_window_view(a[:, 4], 24).mean(axis=1)
            ma96 = np.lib.stride_tricks.sliding_window_view(a[:, 4], 96).mean(axis=1)
            trend = np.r_[np.zeros(95, dtype=bool), ma24[72:] > ma96]
            choose = np.flatnonzero(mask & (a[:, 4] > high) & trend) + extra
            choose = choose[choose < len(t)]
            choose = choose[mask[choose]]
            times = t[choose]
            f = fills(
                minutes,
                times,
                times + horizon * step,
                atr[choose] * scale,
                1,
                np.empty((0, 3)),
                np.empty((0, 5)),
                False,
                0.01,
                delay * MINUTE,
            )
            group = {"t": times, "long": f, "x": np.zeros((len(times), 13))}
            rows = execute(group, "breakout", np.ones(len(times)), None, portfolios[k])
            scores[k].append(rows)
    cases = []
    for variant, by_year in zip(variants, scores, strict=True):
        trades = [r for rows in by_year for r in rows]
        cases.append(
            {
                "parameters": variant,
                **summary(trades),
                "annual": [summary(v)["net_pct"] for v in by_year],
            }
        )
    report = {"symbol": symbol, "timeframe": tf, "cases": cases, "passive_prices": hold}
    (NATIVE / f"{symbol}-{tf}-stress.json").write_text(
        json.dumps(report, indent=2, allow_nan=False)
    )
    for c in cases:
        print(
            symbol,
            tf,
            c["parameters"],
            c["trades"],
            round(c["net_pct"], 2),
            round(c["stress_pct"], 2),
            [round(r, 2) for r in c["annual"]],
            flush=True,
        )


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["--download"]:
        with ThreadPoolExecutor(2) as pool:
            futures = [
                pool.submit(collect, s, tf) for tf in ("4h", "1h") for s in CRYPTO
            ]
            for future in futures:
                future.result()
    else:
        for symbol in CRYPTO:
            for tf in ("4h", "1h"):
                assess(symbol, tf)
