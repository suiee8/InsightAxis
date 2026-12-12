"""Registered offline comparisons on verified candles. These reports cannot authorize a paper trade."""

from __future__ import annotations

import argparse
import json
import warnings
from datetime import UTC, datetime

import numpy as np
from arch import arch_model
from calibration_data import MARKETS, digest
from hmmlearn.hmm import GaussianHMM
from quant_archive import INTERVALS, ROOT, aggregate, load, periods
from scipy.special import logsumexp
from sklearn.decomposition import PCA
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import QuantileRegressor, Ridge
from statsmodels.tsa.api import VAR
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.statespace.structural import UnobservedComponents

SEED = 104729
PROTOCOL = {"v": 2, "fit_share": 0.6, "validation_share": 0.2, "embargo_days": 7,
            "target": "one step log return or variance", "arima": [1, 0, 1], "garch": [1, 1],
            "garch_retry": "normalize by fit-period standard deviation on optimizer failure",
            "har": [1, 5, 22], "var_lags": 2, "hmm_states": 2, "pca_components": 1,
            "ridge": 1, "quantiles": [0.1, 0.9], "seed": SEED}


def load_window(market: str, timeframe: str, source: str) -> tuple[np.ndarray, list[str], np.ndarray]:
    rows: list = []
    fine: list = []
    receipts = []
    coverage_path = ROOT / f"coverage-{source}.json"
    coverage = json.loads(coverage_path.read_text(encoding="utf-8"))
    recorded = {p["period"]: p["sha256"] for p in coverage.get(market, {}).get("receipts", [])}
    for item in periods(market, datetime.now(UTC).date()):
        if item[1] not in recorded:
            continue
        sha, bars, _ = load(market, source, item, download=False)
        if sha != recorded[item[1]]:
            raise ValueError("Archive changed since coverage was registered.")
        receipts.append(sha)
        rows.extend(aggregate(bars, INTERVALS[source], INTERVALS[timeframe]))
        if timeframe == "1d":
            fine.append(np.fromiter((value for row in bars for value in (row[0], row[4])), dtype=float))
    intraday = np.concatenate(fine).reshape(-1, 2) if fine else np.empty((0, 2))
    return np.asarray(rows).reshape(-1, 7), receipts, intraday


def forecast(bars: np.ndarray, timeframe: str, reference: np.ndarray) -> dict:
    span = INTERVALS[timeframe]
    gaps = np.flatnonzero(np.diff(bars[:, 0]) != span)
    # Each fit uses one contiguous segment. Prefer the longest verified segment.
    bars = max(np.split(bars, gaps + 1), key=len)
    n = len(bars) - 1
    fit_end, test_start = int(0.6 * n), int(0.8 * n)
    embargo = 7 * INTERVALS["1d"] // span
    if fit_end < 120 or test_start - fit_end < embargo or n - test_start < 30:
        return {"status": "insufficient_contiguous_data", "bars": len(bars), "needed_embargo_bars": embargo}
    returns = 100 * np.diff(np.log(bars[:, 4]))
    # Each row uses preceding observed returns. No state estimate is smoothed backwards.
    x = np.column_stack([np.roll(returns, j) for j in range(1, 6)])
    y = returns[test_start:]
    prices = bars[:-1, 4]
    true_range = np.maximum.reduce([bars[1:, 2] - bars[1:, 3], abs(bars[1:, 2] - prices), abs(bars[1:, 3] - prices)])
    atr = np.convolve(100 * true_range / prices, np.ones(14) / 14, mode="full")[:n]
    reports: dict = {"zero_return": {"mae": float(np.mean(abs(y)))},
                     "atr_variance_proxy": {"mae": float(np.mean(abs(atr[test_start - 1:-1] ** 2 - y**2)))}}
    a, b = x[5:fit_end], x[test_start:]
    train = returns[5:fit_end]

    def mae(values, target=y):
        values = np.asarray(values)
        if not np.isfinite(values).all():
            return {"status": "nonfinite_forecast"}
        return {"mae": float(np.mean(abs(values - target)))}

    def run(name, job):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", category=RuntimeWarning)
                reports[name] = job()
        except (ValueError, FloatingPointError, np.linalg.LinAlgError) as error:
            reports[name] = {"status": "fit_failed", "reason": type(error).__name__}

    run("ridge", lambda: mae(Ridge(alpha=1).fit(a, train).predict(b)))
    run("gbdt", lambda: mae(HistGradientBoostingRegressor(max_leaf_nodes=7, max_iter=50, l2_regularization=1,
                early_stopping=False, random_state=SEED).fit(a, train).predict(b)))

    def quantile():
        low, high = [QuantileRegressor(quantile=q, alpha=0.001).fit(a[-6000:], train[-6000:]).predict(b)
                     for q in (0.1, 0.9)]
        def pinball(q, p):
            return float(np.mean(np.maximum(q * (y - p), (q - 1) * (y - p))))
        return {"coverage": float(np.mean((low <= y) & (y <= high))), "crossed": int(sum(low > high)),
                "pinball": [pinball(0.1, low), pinball(0.9, high)]}

    def state_space(factory):
        fit = factory(returns[max(0, fit_end - 12000):fit_end]).fit()
        if getattr(fit, "mle_retvals", {}).get("converged") is False:
            return {"status": "nonconvergent"}
        fixed = fit.apply(returns, refit=False)
        return mae(fixed.get_prediction(start=test_start, end=n - 1).predicted_mean)

    def kalman():
        fit = UnobservedComponents(returns[max(0, fit_end - 12000):fit_end], level="local level").fit(disp=False)
        return mae(fit.apply(returns, refit=False).get_prediction(start=test_start, end=n - 1).predicted_mean)

    def garch():
        scale = 1.0
        fit = arch_model(returns[:fit_end], p=1, q=1, rescale=False).fit(disp="off", show_warning=False)
        retried = bool(fit.convergence_flag)
        if retried:
            scale = float(np.std(returns[:fit_end]))
            if scale <= 0:
                return {"status": "nonconvergent"}
            fit = arch_model(returns[:fit_end] / scale, p=1, q=1, rescale=False).fit(disp="off", show_warning=False)
        if fit.convergence_flag:
            return {"status": "nonconvergent"}
        fixed = arch_model(returns / scale, p=1, q=1, rescale=False).fix(fit.params)
        return mae((fixed.conditional_volatility[test_start:] * scale) ** 2, y**2) | {"rescaled_fit": retried}

    def hmm():
        history = returns[max(0, fit_end - 12000):fit_end, None]
        model = GaussianHMM(n_components=2, covariance_type="diag", n_iter=60, random_state=SEED).fit(history)
        probabilities = np.log(np.maximum(model.startprob_, 1e-300))
        transitions = np.log(np.maximum(model.transmat_, 1e-300))
        variances = np.ravel(model.covars_)
        means = np.ravel(model.means_)
        predictions = []
        for observed in returns:
            predictions.append(float(np.exp(probabilities) @ means))
            posterior = probabilities - 0.5 * (np.log(2 * np.pi * variances) + (observed - means) ** 2 / variances)
            probabilities = logsumexp((posterior - logsumexp(posterior))[:, None] + transitions, axis=0)
        return mae(predictions[test_start:])

    run("quantile", quantile)
    run("arima", lambda: state_space(lambda data: ARIMA(data, order=(1, 0, 1))))
    run("kalman", kalman)
    run("garch", garch)
    run("hmm", hmm)
    at = np.searchsorted(reference[:, 0], bars[:, 0])
    if len(reference) and np.all(at < len(reference)) and np.array_equal(reference[at, 0], bars[:, 0]):
        synced = np.column_stack((returns, 100 * np.diff(np.log(reference[at, 4]))))

        def var():
            fitted = VAR(synced[:fit_end]).fit(2)
            return mae([fitted.forecast(synced[i - 2:i], steps=1)[0, 0] for i in range(test_start, n)])

        run("var", var)

        def factor():
            pca = PCA(n_components=1).fit(synced[:fit_end])
            factors = pca.transform(synced)
            return mae(Ridge().fit(factors[:fit_end - 1], returns[1:fit_end]).predict(factors[test_start - 1:-1]))

        run("pca_factor", factor)
    else:
        reports.update(var={"status": "no_synchronized_peer"}, pca_factor={"status": "no_synchronized_peer"})
    return {"status": "offline_only", "n": n, "first": int(bars[0, 0]), "fit_end": int(bars[fit_end, 0]),
            "validation_start": int(bars[test_start, 0]), "last": int(bars[-1, 0]), "models": reports}


def har_rv(fine: np.ndarray, source: str) -> dict:
    span, day = INTERVALS[source], INTERVALS["1d"]
    n = day // span
    rv = []
    for i in np.flatnonzero(fine[:, 0] % day == 0):
        # Include the midnight return from the preceding close.
        if i and i + n <= len(fine) and fine[i + n - 1, 0] - fine[i - 1, 0] == day:
            rv.append((fine[i, 0], np.sum((100 * np.diff(np.log(fine[i - 1:i + n, 1]))) ** 2)))
    array = np.asarray(rv).reshape(-1, 2)
    array = max(np.split(array, np.flatnonzero(np.diff(array[:, 0]) != day) + 1), key=len)
    values = array[:, 1]
    if len(values) < 150:
        return {"status": "insufficient_contiguous_data", "days": len(values)}
    x = np.array([[np.mean(values[i - w:i]) for w in (1, 5, 22)] for i in range(22, len(values))])
    y = values[22:]
    fit_end, test_start = len(x) * 3 // 5, len(x) * 4 // 5
    predicted = np.maximum(0, Ridge().fit(x[:fit_end], y[:fit_end]).predict(x[test_start:]))
    return {"status": "offline_only", "days": len(values), "mae": float(np.mean(abs(predicted - y[test_start:]))),
            "previous_day_mae": float(np.mean(abs(x[test_start:, 0] - y[test_start:])))}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--source", choices=("1m", "15m"), default="15m")
    args = cli.parse_args()
    protocol = digest(json.dumps(PROTOCOL, sort_keys=True).encode())
    report: dict = {"protocol": PROTOCOL, "protocol_sha256": protocol, "source_interval": args.source, "markets": {}}
    peer = {"BTCUSDT": "ETHUSDT", "ETHUSDT": "BTCUSDT", "XAUUSDT": "XAGUSDT", "XAGUSDT": "XAUUSDT"}
    for timeframe in ("15m", "1h", "4h", "1d"):
        data = {name: load_window(name, timeframe, args.source) for name in MARKETS}
        for name, (bars, receipts, fine) in data.items():
            result = forecast(bars, timeframe, data[peer[name]][0])
            if timeframe == "1d":
                result["har_rv"] = har_rv(fine, args.source)
            report["markets"].setdefault(name, {})[timeframe] = result | {"receipts_sha256": digest("".join(receipts).encode())}
    run_id = digest(json.dumps(report, sort_keys=True).encode())
    (ROOT / f"forecast-{run_id}.json").write_text(json.dumps(report, indent=2, allow_nan=False), encoding="utf-8")
    print(f"Registered offline report {run_id}")
