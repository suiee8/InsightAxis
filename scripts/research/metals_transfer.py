"""Offline walk-forward comparison of Binance-only and spot-augmented ridge forecasts."""

import json
from datetime import date, timedelta

import numpy as np
from dukascopy_history import (
    CACHE,
    METALS,
    REV,
    SOURCE,
    STEP,
    check_manifest,
    digest,
    months,
    read,
)
from matched_history import inputs
from quant_archive import epoch

UNTIL = date(2026, 12, 16)
START = date(2026, 11, 1)
DAY = 96
WEEK = 7 * DAY
ARMS = ("binance", "with_dukascopy")


def windows(ts, close):
    """One row per target close, with five prior log returns. Never cross gaps."""
    if (
        len(ts) != len(close)
        or len(ts) < 7
        or np.any(np.diff(ts) <= 0)
        or np.any(ts % STEP)
        or not np.isfinite(close).all()
        or np.any(close <= 0)
    ):
        raise ValueError("Invalid series")
    valid = ts[6:] - ts[:-6] == 6 * STEP
    rows = np.lib.stride_tricks.sliding_window_view(100 * np.diff(np.log(close)), 6)
    return ts[6:][valid], rows[valid]


def fit(local, history=None):
    # Same penalty as matched_history. Give each source half the total weight
    # while retaining the original effective penalty relative to the Binance fit.
    sources = [local] if history is None else [local, history]
    mean = np.mean([rows.mean(axis=0) for rows in sources], axis=0)
    gram = np.zeros((len(mean), len(mean)))
    for rows in sources:
        centered = rows - mean
        gram += (centered.T @ centered) * len(local) / (len(sources) * len(rows))
    beta = np.linalg.solve(gram[:-1, :-1] + np.eye(len(mean) - 1), gram[:-1, -1])
    return {"weights": beta.tolist(), "intercept": float(mean[-1] - mean[:-1] @ beta)}


def predict(model, x):
    return x @ model["weights"] + model["intercept"]


def metrics(y, p):
    moving = y != 0
    return {
        "mae_bp": float(100 * np.mean(abs(p - y))),
        "correct": int(np.sum((np.sign(p) == np.sign(y)) & moving)),
        "direction_pct": float(100 * np.mean(np.sign(p[moving]) == np.sign(y[moving])))
        if moving.any()
        else None,
    }


def summary(y, predictions):
    return {
        "bars": len(y),
        "flat": int(np.sum(y == 0)),
        "up": int(np.sum(y > 0)),
        "no_change_mae_bp": float(100 * np.mean(abs(y))),
        **{key: metrics(y, predictions[key]) for key in ARMS},
    }


def bootstrap(y, a, b):
    # Resample paired UTC days to retain within-day dependence.
    rng = np.random.default_rng(104729)
    idx = rng.integers(len(y) // DAY, size=(10000, len(y) // DAY))

    def sums(x):
        return x.reshape(-1, DAY).sum(axis=1)[idx].sum(axis=1)

    def correct(p):
        return ((np.sign(p) == np.sign(y)) & (y != 0)).astype(int)

    count = sums(y != 0)
    delta = sums(correct(b) - correct(a))
    acc = 100 * delta[count > 0] / count[count > 0]
    mae = 100 * sums(abs(b - y) - abs(a - y)) / len(y)
    return {
        "direction_delta_pp": np.percentile(acc, [2.5, 97.5]).tolist()
        if len(acc)
        else None,
        "mae_delta_bp": np.percentile(mae, [2.5, 97.5]).tolist(),
    }


def evaluate(local, history):
    if len(local) != (UNTIL - START).days * DAY - 6:
        raise ValueError("Binance evaluation requires complete days")
    folds = []
    predictions = {key: [] for key in ARMS}
    for week in (3, 2, 1):
        test = len(local) - week * WEEK
        train = local[: test - WEEK]
        data = local[test : test + WEEK]
        models = {"binance": fit(train), "with_dukascopy": fit(train, history)}
        outputs = {key: predict(m, data[:, :5]) for key, m in models.items()}
        for key in ARMS:
            predictions[key].extend(outputs[key])
        start = UNTIL - timedelta(weeks=week)
        folds.append(
            {
                "test_start": str(start),
                "train_until_exclusive": str(start - timedelta(days=7)),
                "training_rows": len(train),
                "models": models,
                **summary(data[:, 5], outputs),
            }
        )
    y = local[-3 * WEEK :, 5]
    pred = {k: np.asarray(v) for k, v in predictions.items()}
    result = summary(y, pred)
    result["paired_day_interval_95"] = bootstrap(y, *pred.values())
    result["folds"] = folds
    return result, np.column_stack([y, *pred.values()])


def run(symbol, partitions):
    ts, close = [np.concatenate([p[i] for p in partitions]) for i in (0, 1)]
    if ts[-1] >= epoch(date(2025, 3, 1)):
        raise ValueError("Excluded source period")
    _, history = windows(ts, close)
    closes, differences, hashes = inputs(symbol + "T", UNTIL)
    targets, local = windows(
        np.arange(epoch(START), epoch(UNTIL), STEP), np.array(closes)
    )
    report, predictions = evaluate(local, history)
    path = CACHE / (symbol + "-predictions.csv")
    np.savetxt(
        path,
        np.column_stack([targets[-len(predictions) :], predictions]),
        delimiter=",",
        header="bar_open_utc_ms,actual_pct,binance_pct,with_dukascopy_pct",
        comments="",
        fmt=["%d", "%.16g", "%.16g", "%.16g"],
    )
    return {
        **report,
        "ticks": sum(p[2]["ticks"] for p in partitions),
        "spot_bars": len(ts),
        "spot_training_rows": len(history),
        "spot_first_ms": int(ts[0]),
        "spot_last_ms": int(ts[-1]),
        "spot_sources": [p[2] for p in partitions],
        "binance_sources": hashes,
        "binance_open_discrepancies": differences,
        "prediction_sha256": digest(path.read_bytes()),
    }


if __name__ == "__main__":
    data = {s: [read(s, start) for start, _ in months()] for s in METALS}
    check_manifest(
        [record for partitions in data.values() for _, _, record in partitions]
    )
    report = {
        "source": SOURCE,
        "revision": REV,
        "until_exclusive": str(UNTIL),
        "markets": {},
    }
    for symbol in METALS:
        result = run(symbol, data[symbol])
        report["markets"][symbol] = result
        print(
            symbol,
            {
                k: result[k]
                for k in (*ARMS, "paired_day_interval_95", "spot_training_rows")
            },
        )
    (CACHE / "backtest.json").write_text(json.dumps(report, indent=2, allow_nan=False))
