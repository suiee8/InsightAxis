"""Offline rolling evaluation of next-hour direction. No deployment or order path."""

import argparse
import hashlib
import json
import platform
import time
import tracemalloc
from datetime import date
from pathlib import Path

import numpy as np

DAY = 86_400_000
RIDGE = 10.0
WARMUP = 7
FEATURES = [
    "last_return",
    "six_hour_return",
    "volatility",
    "range",
    "volume_ratio",
    "taker_imbalance",
]
MARKETS = {"BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"}


def numeric_matrix(rows, width):
    """Check JSON types before NumPy can convert booleans or strings to numbers."""
    if not isinstance(rows, list) or any(
        not isinstance(row, list)
        or len(row) != width
        or any(type(value) not in (int, float) for value in row)
        for row in rows
    ):
        raise ValueError("expected numeric JSON rows")
    try:
        matrix = np.asarray(rows, dtype=float)
    except OverflowError as exc:
        raise ValueError("numeric value outside float range") from exc
    if not np.isfinite(matrix).all():
        raise ValueError("non-finite numeric value")
    return matrix


def probability(logits):
    return 1 / (1 + np.exp(-np.clip(logits, -30, 30)))


def fit(x, y, test):
    """Ridge logistic classifier with all transforms fitted on prior days only."""
    center = x.mean(axis=0)
    scale = x.std(axis=0)
    scale[scale < 1e-10] = 1

    def design(values):
        z = np.clip((values - center) / scale, -5, 5)
        return np.column_stack((np.ones(len(z)), z))

    train = design(x)
    penalty = RIDGE * np.eye(train.shape[1])
    penalty[0, 0] = 0
    beta = np.zeros(train.shape[1])
    for _ in range(50):
        pred = probability(train @ beta)
        hessian = (train.T * (pred * (1 - pred))) @ train + penalty
        step = np.linalg.solve(hessian, train.T @ (pred - y) + penalty @ beta)
        beta -= step
        if np.max(np.abs(step)) < 1e-9:
            return probability(design(test) @ beta)
    raise ValueError("model did not converge")


def evaluate(rows, end):
    if rows == []:
        return {"status": "insufficient data", "scored": 0}
    matrix = numeric_matrix(rows, len(FEATURES) + 2)
    t, x, y = matrix[:, 0], matrix[:, 1:-1], matrix[:, -1]
    if (
        np.any(t < 0)
        or np.any(t >= end)
        or np.any(t % 3_600_000)
        or np.any(np.diff(t) <= 0)
        or not np.isin(y, [0, 1]).all()
    ):
        raise ValueError("invalid timestamp, ordering or label")
    days, starts, counts = np.unique(t // DAY, return_index=True, return_counts=True)
    if np.any(counts != 17) or np.any(t[starts] % DAY != 7 * 3_600_000):
        raise ValueError("incomplete day")
    forecasts = []
    for d in range(WARMUP, len(days)):
        cut = starts[d]
        test = slice(cut, cut + counts[d])
        prior = y[:cut]
        if prior.min() == prior.max():
            continue
        base = np.full(counts[d], prior.mean())
        momentum = fit(x[:cut, :2], prior, x[test, :2])
        full = fit(x[:cut], prior, x[test])
        forecasts.append(np.column_stack((t[test], y[test], base, momentum, full)))
    if not forecasts:
        return {"status": "insufficient data", "scored": 0}
    predictions = np.vstack(forecasts)
    errors = (predictions[:, 2:] - predictions[:, 1:2]) ** 2
    return {
        "status": "research only",
        "scored": len(errors),
        "test_days": len(forecasts),
        "first_test_ms": int(predictions[0, 0]),
        "last_test_ms": int(predictions[-1, 0]),
        "brier": dict(
            zip(
                ("prior_rate", "momentum", "six_features"),
                errors.mean(0).tolist(),
                strict=True,
            )
        ),
        "prediction_digest": hashlib.sha256(
            predictions[:, [0, 2, 3, 4]].round(10).astype("<f8").tobytes()
        ).hexdigest(),
    }


def experiment(raw, expected):
    digest = hashlib.sha256(raw).hexdigest()
    if digest != expected:
        raise ValueError("dataset digest mismatch")
    data = json.loads(raw)
    if (
        data["schema"] != 1
        or data["features"] != FEATURES
        or set(data["markets"]) != MARKETS
    ):
        raise ValueError("unrecognized dataset")
    end = (date.fromisoformat(data["end_exclusive"]) - date(1970, 1, 1)).days * DAY
    return {
        "dataset": digest,
        "source_digest": data["source_digest"],
        "excluded": data["excluded"],
        "end_exclusive": data["end_exclusive"],
        "warmup_days": WARMUP,
        "ridge": RIDGE,
        "target": "hourly close above open",
        "promotion": False,
        "markets": {s: evaluate(rows, end) for s, rows in data["markets"].items()},
    }


def measure(raw, expected):
    source = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    tracemalloc.start()
    start = time.perf_counter()
    try:
        result = experiment(raw, expected)
        elapsed = time.perf_counter() - start
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    report = {
        "result": result,
        "code_sha256": source,
        "python": platform.python_version(),
        "numpy": np.__version__,
        "elapsed_seconds": elapsed,
        "peak_traced_bytes": peak,
        "compute_units": None,
    }
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    path = parser.parse_args().dataset
    print(
        json.dumps(
            measure(path.read_bytes(), path.stem),
            sort_keys=True,
            indent=2,
            allow_nan=False,
        )
    )
