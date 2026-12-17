"""External robustness check and a paired older-data ablation for spot crypto."""

import json
from datetime import date

import numpy as np
import polars as pl
from confidence_data import NEW, source
from expanded_execution import fills
from expanded_history import CRYPTO, MINUTE, UNTIL
from expanded_inputs import features
from expanded_replay import aggregate
from expanded_scores import account, execute, summary, write
from insightaxis_api.ledger.learning_calibration import fit_logistic, sigmoid
from native_sensitivity import levels
from older_crypto import EXTRA, bitstamp, kraken
from quant_archive import DAY, epoch

PRE = epoch(date(2017, 8, 1))
HOUR = 3600000


def old_btc():
    raw = (
        pl.scan_csv(bitstamp(), null_values="NaN")
        .select(
            (pl.col("Timestamp") * 1000).alias("time"), "Open", "High", "Low", "Close"
        )
        .filter((pl.col("time") >= epoch(date(2012, 1, 1))) & (pl.col("time") < PRE))
    )
    obs = raw.drop_nulls().collect(engine="streaming").to_numpy()
    if (
        not np.isfinite(obs).all()
        or np.any(np.diff(obs[:, 0]) <= 0)
        or np.any(obs[:, 0] % MINUTE)
        or np.any(obs[:, 3] <= 0)
        or np.any(obs[:, 3] > np.minimum(obs[:, 1], obs[:, 4]))
        or np.any(obs[:, 2] < np.maximum(obs[:, 1], obs[:, 4]))
    ):
        raise ValueError("Invalid Bitstamp trade data")
    bars = aggregate(obs, HOUR * 4, complete=False)
    good, x, atr, rules = features(bars, 4 * HOUR, False)
    t = bars[:, 0].astype(np.int64) + 4 * HOUR
    mask = (
        good & (rules[:, 0] == 1) & (t >= epoch(date(2013, 1, 1))) & (t + 5 * DAY < PRE)
    )
    # No interpolation of empty minutes. The order lapses if the next print is too late.
    times = t[mask]
    result = fills(
        obs,
        times,
        times + 5 * DAY,
        atr[mask],
        1,
        np.empty((0, 3)),
        np.empty((0, 5)),
        False,
        0.01,
        MINUTE,
    )
    rows = execute(
        {"long": result, "t": times, "x": x[mask]},
        "breakout",
        np.ones(len(times)),
        None,
        account(),
    )
    reports = []
    for yr in range(2013, 2018):
        sample = [
            r
            for r in rows
            if epoch(date(yr, 1, 1)) <= r["decision"] < epoch(date(yr + 1, 1, 1))
        ]
        reports.append({"year": yr, **summary(sample)})
    adverse = 100 * (
        np.prod([1 + (min(-0.0025, r["net"]) if r["gap"] else r["net"]) for r in rows])
        - 1
    )
    return {
        "traded_minutes": len(obs),
        "annual": reports,
        "total": summary(rows),
        "adverse_gap_pct": adverse,
    }


def forecast_rows(series):
    # Hourly close timestamps in both source formats are the opening time of the bar.
    t = series[:, 0].astype(np.int64) + HOUR
    p = np.log(series[:, 1])
    if np.any(np.diff(t) <= 0) or not np.isfinite(p).all():
        raise ValueError("Invalid hourly input")
    i = np.arange(168, len(series) - 24)
    i = i[(t[i + 24] - t[i - 168]) == 192 * HOUR]
    vol = np.lib.stride_tricks.sliding_window_view(np.diff(p), 72).std(axis=1)
    unit = np.maximum(vol[i - 72], 1e-5)
    x = np.column_stack(
        [
            *[(p[i] - p[i - h]) / (unit * np.sqrt(h)) for h in [1, 4, 12, 24, 48, 168]],
            np.log(unit),
        ]
    )
    return t[i], x, (p[i + 24] > p[i]).astype(float)


def check_crypto(symbol, other):
    native = levels(symbol, "1h")[:, [0, 4]]
    overlap, i, j = np.intersect1d(
        native[:, 0], other[:, 0], assume_unique=True, return_indices=True
    )
    clean = np.diff(overlap) == HOUR
    corr = float(
        np.corrcoef(
            np.diff(np.log(native[i, 1]))[clean], np.diff(np.log(other[j, 1]))[clean]
        )[0, 1]
    )
    new = source(symbol, NEW)[0]["1h"][:, [0, 4]]
    # Only non-overlapping history is allowed for pretraining.
    earlier = forecast_rows(other[other[:, 0] < PRE])
    old = forecast_rows(native)
    recent = forecast_rows(new)
    out = []
    for yr in range(2020, 2027):
        cutoff = epoch(UNTIL) if yr == 2026 else epoch(date(yr, 1, 1))
        t, x, y = recent if yr == 2026 else old
        first = epoch(date(2026, 11, 25)) if yr == 2026 else cutoff
        test = (t >= first) & (t + DAY < epoch(date(yr + 1, 1, 1)))
        for mode in ("binance", "plus_kraken"):
            pool = [old] if mode == "binance" else [earlier, old]
            clock, z, v = [np.concatenate(tuples) for tuples in zip(*pool, strict=True)]
            train = clock + 2 * DAY < cutoff
            if np.any(np.diff(clock) <= 0) or not train.any() or not test.any():
                raise ValueError("Wrong training calendar")
            mu = z[train].mean(0)
            sd = np.maximum(z[train].std(0), 1e-6)
            beta = fit_logistic(np.clip((z[train] - mu) / sd, -5, 5), v[train], 100.0)
            pred = sigmoid(beta[0] + np.clip((x[test] - mu) / sd, -5, 5) @ beta[1:])
            out.append(
                {
                    "symbol": symbol,
                    "year": yr,
                    "training": mode,
                    "train": int(train.sum()),
                    "scored": int(test.sum()),
                    "accuracy_pct": 100 * np.mean((pred >= 0.5) == y[test]),
                    "brier": np.mean((pred - y[test]) ** 2),
                    "prior_brier": np.mean((v[train].mean() - y[test]) ** 2),
                }
            )
    return out, {
        "exchange_comparison_hours": int(clean.sum()),
        "hourly_return_correlation": corr,
        "additional_examples": len(earlier[0]),
    }


if __name__ == "__main__":
    data = kraken()
    report = {"bitstamp": old_btc()}
    rows = []
    for s in CRYPTO:
        result, report[s] = check_crypto(s, data[s])
        rows.extend(result)
    write(EXTRA / "ablation.csv", rows)
    (EXTRA / "external.json").write_text(json.dumps(report, indent=2, allow_nan=False))
    print(json.dumps(report))
