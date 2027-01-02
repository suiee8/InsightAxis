"""All event intervals are inclusive. Split on the union of asset clocks."""

import numpy as np


def intervals(start, end):
    a, b = np.asarray(start), np.asarray(end)
    if a.ndim != 1 or a.shape != b.shape or (b < a).any():
        raise ValueError("invalid event intervals")
    return a, b


def walk_forward(start, end, train, test, embargo=0, rolling=False):
    """Widths count distinct decision times. Embargo counts timestamp units."""
    a, b = intervals(start, end)
    clock = np.unique(a)
    if min(train, test) < 1 or embargo < 0:
        raise ValueError("invalid window")
    for i in range(train, len(clock) - test + 1, test):
        left = clock[i - train] if rolling else clock[0]
        fit = (a >= left) & (b + embargo < clock[i])
        # Reserve the whole label path inside the test period.
        score = (a >= clock[i]) & (b <= clock[i + test - 1])
        yield np.flatnonzero(fit), np.flatnonzero(score)


def purged_kfold(start, end, k, embargo=0):
    """Diagnostic only. Future folds are never used for walk-forward forecasts."""
    a, b = intervals(start, end)
    clock = np.unique(a)
    if not 2 <= k <= len(clock) or embargo < 0:
        raise ValueError("invalid folds")
    for times in np.array_split(clock, k):
        hold = (a >= times[0]) & (a <= times[-1])
        fit = (b < times[0]) | (a > b[hold].max() + embargo)
        yield np.flatnonzero(fit), np.flatnonzero(hold)


def uniqueness(start, end):
    """Mean inverse concurrency over each event on one asset's integer bar clock."""
    a, b = intervals(start, end)
    if not len(a):
        return np.array([])
    a, b = a - a.min(), b - a.min()
    delta = np.zeros(b.max() + 2)
    np.add.at(delta, a, 1)
    np.add.at(delta, b + 1, -1)
    mass = np.r_[0, np.cumsum(1 / np.maximum(1, delta.cumsum()))]
    return (mass[b + 1] - mass[a]) / (b - a + 1)
