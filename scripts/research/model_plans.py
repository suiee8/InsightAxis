"""Disjoint hypothetical entry windows. No replay observation is a forward observation."""

import json
import subprocess
from datetime import UTC, datetime

import numpy as np

from model_fits import QUANTILES, classifier, quantiles
from model_metrics import DAY, fit_end, paired


def entry_rows(series, worker):
    picked = json.loads(subprocess.check_output(["node", str(worker)], input=series.astype("<f8").tobytes()))
    features, labels, times = [], [], []
    for k, side, market, level, atr in picked:
        window = series[k + 2 : k + 50]
        if len(window) != 48 or atr <= 0:
            continue
        touched = [
            j
            for j, bar in enumerate(window[:3])
            if market or (bar[3] <= level if side > 0 else bar[2] >= level)
        ]
        if not touched:
            continue
        fill = touched[0]
        entry = window[fill, 1]
        if not market and (entry - level) * side > 0:
            # Cannot order a limit touch and the extremes within the same OHLC bar.
            continue
        path = side * (window[fill:, 2:4] - entry) / atr
        close = series[k, 4]
        vol = series[k - 19 : k + 1, 5]
        if vol.mean() <= 0:
            continue
        features.append(
            [
                side,
                side * (close - level) / atr,
                atr / close,
                side * np.log(close / series[k - 20, 4]),
                np.std(np.diff(np.log(series[k - 20 : k + 1, 4]))),
                vol[-1] / vol.mean(),
            ]
        )
        labels.append([max(0, path.max()), max(0, -path.min())])
        times.append([series[k - 999, 0], series[k + 1, 0], window[-1, 0] + series[1, 0] - series[0, 0]])
    return np.asarray(features), np.asarray(labels), np.asarray(times)


def excursion_trial(rows, col, cutoff, width):
    x, y, t = rows
    if len(t) < 390:
        raise ValueError("short filled entry history")
    start = cutoff - width * 3 * DAY
    use = np.flatnonzero(
        (t[:, 1] >= start)
        & (t[:, 1] < cutoff)
        & (t[:, 2] <= start + ((t[:, 1] - start) // (width * DAY) + 1) * width * DAY)
    )
    groups = {}
    for i in use:
        dt = datetime.fromtimestamp(t[i, 1] / 1000, UTC)
        groups.setdefault((dt.year, dt.month), []).append(i)
    results, crossed = [], 0
    for ids in groups.values():
        end = fit_end(t[:, 2], t[ids[0], 0])
        if end < 300:
            raise ValueError("short purged excursion fit")
        train = slice(end - 300, end)
        pred = quantiles(x[train], y[train, col], x[ids])
        ref = np.quantile(y[train, col], QUANTILES)
        crossed += int(np.any(np.diff(pred, axis=1) < 0, axis=1).sum())
        for i, estimates in zip(ids, pred, strict=True):
            results.append(((t[i, 1] - start) // DAY, y[i, col], *estimates, *ref))
    if len(results) < 90:
        raise ValueError("short excursion OOS")
    data = np.array(results)
    fitted, base = data[:, 2:7], data[:, 7:]

    def pinball(estimate):
        diff = data[:, 1:2] - estimate
        return np.maximum(QUANTILES * diff, (np.asarray(QUANTILES) - 1) * diff)

    actual, naive = pinball(fitted), pinball(base)
    coverage = (data[:, 1:2] <= fitted).mean(0)
    guard = (
        not crossed
        and np.all(fitted >= 0)
        and np.all(actual.mean(0) <= 1.02 * naive.mean(0))
        and np.all(np.abs(coverage - QUANTILES) <= 0.05)
    )
    return {
        "tests": {"unconditional": paired(data[:, 0], naive.mean(1), actual.mean(1), width=width)},
        "threshold": {"unconditional": 0.03},
        "guard": bool(guard),
        "coverage": coverage.tolist(),
        "crossings": crossed,
        "pinball": actual.mean(0).tolist(),
        "reference": naive.mean(0).tolist(),
    }


def probability_trial(x, y, t, prediction_groups, start, width, kind):
    from sklearn.metrics import roc_auc_score, log_loss

    rows = []
    for ids in prediction_groups:
        end = fit_end(t[:, 2], t[ids[0], 0])
        if end < 420:
            raise ValueError("short calibration history")
        bands = slice(end - 60, end)
        end = fit_end(t[:, 2], t[bands.start, 0])
        cal = slice(end - 60, end)
        end = fit_end(t[:, 2], t[cal.start, 0])
        if end < 300 or len(np.unique(y[bands])) != 2:
            raise ValueError("insufficient purged fit")
        fit = slice(end - 300, end)
        estimates = [np.full(len(ids), (y[fit].sum() + 1) / 302)]
        for name in ["simple", "logistic"] + (["boost"] if kind == "boost" else []):
            estimates.append(classifier(x[fit], y[fit], x[cal], y[cal], x[ids], name))
        rows.extend(np.column_stack(((t[ids, 1] - start) // DAY, y[ids], *estimates)))
    data = np.asarray(rows)
    if len(data) < 90 or any(len(np.unique(data[data[:, 0] // width == f, 1])) != 2 for f in range(3)):
        raise ValueError("one-class validation fold")
    actual, forecast = data[:, 1], data[:, -1]
    bins = np.minimum((forecast * 5).astype(int), 4)
    ece = sum(abs((actual - forecast)[bins == b].sum()) for b in range(5)) / len(data)
    metrics = [
        {
            "auc": float(roc_auc_score(actual, p)),
            "logloss": float(log_loss(actual, np.clip(p, 1e-6, 1 - 1e-6))),
        }
        for p in data[:, 2:].T
    ]
    guard = (
        ece <= 0.05
        and metrics[-1]["auc"] >= max(0.55, metrics[1]["auc"] + 0.01)
        and all(metrics[-1]["logloss"] < m["logloss"] for m in metrics[:2])
    )
    tests = {
        name: paired(data[:, 0], (p - actual) ** 2, (forecast - actual) ** 2, width=width)
        for name, p in zip(["rate", "simple", "logistic"], data[:, 2:-1].T)
    }
    return {
        "tests": tests,
        "threshold": {k: 0.01 if k == "logistic" else 0.02 for k in tests},
        "guard": bool(guard),
        "metrics": metrics,
        "ece": float(ece),
    }
