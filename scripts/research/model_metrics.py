"""Purged forward boundaries and dependence-aware forecast comparisons."""

import math
from statistics import NormalDist

import numpy as np

from insightaxis_api.ledger.temporal_risk import BLOCK_DAYS, BOOTSTRAP_SEED

DAY = 86400000


def fit_end(label_at, first_input):
    """Exclusive training boundary. A label must be known before the embargo."""
    if np.any(np.diff(label_at) < 0):
        raise ValueError("unordered labels")
    return int(np.searchsorted(label_at, first_input - 7 * DAY, side="right"))


def holm(p_values):
    order = sorted(p_values, key=p_values.get)
    adjusted = {}
    prev = 0.0
    for i, key in enumerate(order):
        p = p_values[key]
        prev = min(1.0, max(prev, (len(order) - i) * p)) if 0 <= p <= 1 else 1.0
        adjusted[key] = prev
    return adjusted


def paired(days, base, model, horizon=1, width=120):
    """Three calendar folds, one loss per origin. Keep gaps on the UTC grid."""
    day = np.asarray(days, dtype=int)
    a, b = np.asarray(base), np.asarray(model)
    delta = a - b
    if not np.all(np.isfinite(delta)) or min(day) < 0 or max(day) >= 3 * width:
        raise ValueError("invalid losses")
    n = len(delta)
    w = np.bincount(day, minlength=3 * width).reshape(3, width)
    v = np.bincount(day, weights=delta, minlength=3 * width).reshape(3, width)
    if w.sum(axis=1).min() < 30 or np.count_nonzero(w) < 30:
        raise ValueError("insufficient_origins")
    effect = delta.mean()
    centered = v - w * effect
    lag = max(7, math.ceil(horizon) - 1)
    variance = np.sum(centered**2)
    for k in range(1, lag + 1):
        variance += 2 * (1 - k / (lag + 1)) * np.sum(centered[:, k:] * centered[:, :-k])
    p = NormalDist().cdf(-effect * n / math.sqrt(variance)) if variance > 0 else 1.0
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    draws = []
    for _ in range(20):
        starts = rng.integers(width, size=(100, 3, math.ceil(width / BLOCK_DAYS), 1))
        idx = ((starts + np.arange(BLOCK_DAYS)) % width).reshape(100, 3, -1)[:, :, :width]
        rows = np.arange(3)[None, :, None]
        counts = w[rows, idx].sum((1, 2))
        good = counts > 0
        draws.extend(v[rows, idx].sum((1, 2))[good] / counts[good])
    if not draws:
        raise ValueError("undefined bootstrap")
    return dict(
        n=n,
        days=int(np.count_nonzero(w)),
        base=float(a.mean()),
        model=float(b.mean()),
        improvement=float(effect),
        folds=(v.sum(1) / w.sum(1)).tolist(),
        p=p,
        draws=len(draws),
        interval=np.quantile(draws, [0.025, 0.975]).tolist(),
    )


def decision(results, thresholds, replay=None):
    """Decision-changing results must also clear the phase 22 paired replay."""
    for name, floor in thresholds.items():
        test = results.get(name)
        if (
            not test
            or test.get("adjusted", 1.0) > 0.05
            or sum(x > 0 for x in test["folds"]) < 2
            or test["improvement"] < (floor * test["base"] if floor >= 0 else -floor)
        ):
            return "forecast gate failed"
    if not replay:
        return "paired replay unavailable"
    if not (
        replay["n"] >= 30
        and replay["occupied_days"] >= 30
        and replay["all_funding_comparable"]
        and min(replay["acted"].values()) >= 30
        and replay["delta_95"][0] >= 0.0
        and replay["stress_delta"] >= 0.0
        and replay["mean_delta"] >= 0.0
        and replay["drawdown"]["challenger"] <= replay["drawdown"]["champion"]
    ):
        return "replay regression or inadequate support"
    return "eligible"
