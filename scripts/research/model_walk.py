"""Rolling prediction on a single continuous, registered series."""

from datetime import UTC, datetime

import numpy as np

from model_fits import density, filtered, garch, har, hmm_fit, ou
from model_metrics import DAY, paired


def origins(ts, cutoff, horizon, monthly=False):
    """Each block matures independently. Return indices of the first future bar."""
    ids = np.flatnonzero((ts >= cutoff - 360 * DAY) & (ts < cutoff))
    group = {}
    span = int(ts[1] - ts[0])
    for i in ids:
        t = int(ts[i])
        block = (t - cutoff) // (120 * DAY)
        if t + horizon * span > cutoff + (block + 1) * 120 * DAY:
            continue
        d = datetime.fromtimestamp(t / 1000, UTC)
        start = t // DAY * DAY - (d.day - 1 if monthly else d.weekday()) * DAY
        group.setdefault(start, []).append(i)
    for start, values in group.items():
        yield int(np.searchsorted(ts, start)), np.array(values)


def compare(days, target, predicted, references, metric, threshold, horizon=1):
    def loss(f):
        if metric == "QLIKE":
            if min(f) <= 0 or min(target) <= 0:
                raise ValueError("invalid variance")
            ratio = target / f
            return ratio - np.log(ratio) - 1
        return abs(f - target) if metric == "MAE" else (f - target) ** 2

    tests = {name: paired(days, loss(ref), loss(predicted), horizon) for name, ref in references.items()}
    extra = (
        {
            name: paired(days, (ref - target) ** 2, (predicted - target) ** 2, horizon)
            for name, ref in references.items()
        }
        if metric != "MSE"
        else {}
    )
    return {
        "tests": tests,
        "threshold": {k: threshold for k in tests},
        "MSE": extra,
        "guard": all(t["improvement"] >= 0 for t in extra.values()),
    }


def volatility(name, ts, returns, rv, cutoff, h):
    rows = []
    for refit, i in origins(ts, cutoff, h):
        if name == "HAR":
            end = refit - 7 - 22
            forecast = har(rv, end, i, h)
            start = end - h - 364 - 22
        else:
            end = refit - 7
            start = end - 730
            if start < 1:
                raise ValueError("short GARCH fit")
            values, _ = garch(returns[start:end], returns[end : i[-1]], name == "GJR")
            forecast = values[i - end, int(h == 7)]
        ewma = rv[start]
        ref = []
        for k in range(start, i[-1]):
            ewma = 0.94 * ewma + 0.06 * rv[k]
            ref.append(ewma)
        for j, f in zip(i, forecast, strict=True):
            rows.append((j, f, np.sum(rv[j : j + h]), h * rv[j - 1], h * ref[j - start - 1]))
    idx, f, y, naive, ewma = np.asarray(rows).T
    days = (ts[idx.astype(int)] - cutoff) // DAY + 360
    return compare(days, y, f, {"naive": naive, "EWMA": ewma}, "QLIKE", 0.02, h)


def hmm_trial(ts, r, rv, cutoff, states):
    x = np.column_stack([r, np.log(rv)])
    records, agreement = [], []
    last = None
    for origin, i in origins(ts, cutoff, 1, True):
        end = origin - 7 - 1
        fit = x[end - 365 : end]
        if len(fit) != 365:
            raise ValueError("short regime fit")
        params = hmm_fit(fit, states)
        edges = np.quantile(fit[:-1, 1], [1 / 3, 2 / 3])
        rule = np.searchsorted(edges, fit[:-1, 1])
        bins = [fit[1:][rule == k] for k in range(3)]
        if any(len(b) < 2 or min(b.var(0)) <= 0 for b in bins):
            raise ValueError("missing regime reference")
        history = x[end - 365 : min(len(x), max(i[-1] + 1, origin + 30))]
        path = filtered(params, history)
        if last is not None and origin + 30 <= len(x):
            previous = filtered(last, history)
            j = origin - end + 365
            agreement.append(
                np.mean(
                    [
                        np.argmax(a[1]) == np.argmax(b[1])
                        for a, b in zip(previous[j : j + 30], path[j : j + 30], strict=True)
                    ]
                )
            )
        last = params
        for j in i:
            group = bins[np.searchsorted(edges, x[j - 1, 1])]
            ll, post = path[j - end + 365]
            records.append(
                ((ts[j] - cutoff) // DAY + 360, -density(x[j], group.mean(0), group.var(0)), -ll, *post)
            )
    a = np.array(records)
    occupancy = a[:, 3:].mean(0)
    return {
        "tests": {"rule": paired(a[:, 0], a[:, 1], a[:, 2])},
        "threshold": {"rule": -0.02},
        "occupancy": occupancy.tolist(),
        "agreement": float(np.mean(agreement)),
        "guard": bool(min(occupancy) >= 0.1 and np.mean(agreement) >= 0.8),
    }


def diagnostics(name, ts, log, peer, cutoff):
    r = np.diff(log, prepend=np.nan)
    other = np.diff(peer, prepend=np.nan) if peer is not None else None
    rows, granger = [], []
    if name == "Kalman":
        from talib import EMA, WMA

        ema = EMA(log, 20)
        hma = WMA(2 * WMA(log, 10) - WMA(log, 20), 4)
    for origin, i in origins(ts, cutoff, 1):
        end = origin - 7 * (DAY // int(ts[1] - ts[0])) - 5
        begin = end - 1000
        if begin < 6:
            raise ValueError("short diagnostic fit")
        fit = r[begin:end]
        if name in ("OLS", "ridge"):

            def lagged(j):
                return np.column_stack([r[j - k] for k in range(1, 6)])

            x = lagged(np.arange(begin, end))
            scale = x.std(0)
            if min(scale) <= 0:
                raise ValueError("degenerate scale")
            z = (x - x.mean(0)) / scale
            w = np.linalg.solve(z.T @ z + int(name == "ridge") * np.eye(5), z.T @ (fit - fit.mean()))
            f = fit.mean() + (lagged(i) - x.mean(0)) / scale @ w
        elif name == "VAR":
            from statsmodels.tsa.vector_ar.var_model import VAR

            both = np.column_stack((r, other))
            trained = VAR(both[begin:end]).fit(2)
            if not trained.is_stable():
                raise ValueError("unstable VAR")
            granger.append([float(trained.test_causality(k, 1 - k, kind="f").pvalue) for k in (0, 1)])
            f = trained.intercept[0] + sum(both[i - j - 1] @ coef[0] for j, coef in enumerate(trained.coefs))
        elif name == "ARIMA":
            from statsmodels.tsa.arima.model import ARIMA

            trained = ARIMA(fit, order=(1, 0, 1)).fit()
            if (
                not trained.mle_retvals["converged"]
                or np.any(abs(trained.arroots) <= 1)
                or np.any(abs(trained.maroots) <= 1)
            ):
                raise ValueError("ARIMA convergence or roots")
            # Use only past observations for one-step forecasts.
            f = (
                trained.apply(r[begin : i[-1]], refit=False)
                .get_prediction(start=int(i[0] - begin), end=int(i[-1] - begin))
                .predicted_mean
            )
        elif name == "Kalman":
            from statsmodels.tsa.statespace.structural import UnobservedComponents

            trained = UnobservedComponents(log[begin:end], level="local linear trend").fit(disp=False)
            if not trained.mle_retvals["converged"]:
                raise ValueError("Kalman nonconvergence")
            applied = trained.apply(log[begin : i[-1]], refit=False)
            level, slope = applied.filtered_state[:, i - 1 - begin]
            if not np.isfinite(applied.filtered_state_cov).all():
                raise ValueError("invalid covariance")
            rows.append(
                np.column_stack((i, log[i], level + slope, ema[i - 1], hma[i - 1], level, log[i - 1]))
            )
            continue
        else:
            raise ValueError("unregistered model")
        rows.append(np.column_stack((i, r[i], f, np.zeros(len(i)), np.full(len(i), fit.mean()))))
    a = np.concatenate(rows)
    day = (ts[a[:, 0].astype(int)] - cutoff) // DAY + 360
    if name == "Kalman":

        def lag(x):
            change, raw = np.diff(x), np.diff(a[:, 6])
            corr = [np.corrcoef(change[10:], raw[10 - j : len(raw) - j])[0, 1] for j in range(11)]
            if not np.isfinite(corr).all():
                raise ValueError("undefined lag")
            return int(np.argmax(corr))

        result = compare(day, a[:, 1], a[:, 2], {"EMA": a[:, 3], "HMA": a[:, 4]}, "MSE", 1 - 0.98**2)
        result["lag"] = [lag(a[:, k]) for k in (5, 3, 4)]
        result["tracking"] = [float(np.mean((a[:, k] - a[:, 6]) ** 2) ** 0.5) for k in (5, 3, 4)]
        result["guard"] = all(result[k][0] <= min(result[k][1:]) for k in ("lag", "tracking"))
        return result
    result = compare(day, a[:, 1], a[:, 2], {"zero": a[:, 3], "mean": a[:, 4]}, "MAE", 0.02)
    if granger:
        result["granger"] = granger
    return result


def ratio_trial(ts, x, cutoff):
    rows = []
    for origin, i in origins(ts, cutoff, 6):
        end = origin - 7 * 6 - 1
        fit = x[end - 541 : end]
        if len(fit) != 541:
            raise ValueError("short ratio history")
        equilibrium, b, half = ou(fit)
        if not 2 <= half <= 60:
            raise ValueError("ratio half-life outside bounds")
        rows.extend(zip(i, equilibrium + (x[i - 1] - equilibrium) * b**6, strict=True))
    idx, f = np.array(rows).T
    i = idx.astype(int)
    result = compare((ts[i] - cutoff) // DAY + 360, x[i + 5], f, {"walk": x[i - 1]}, "MSE", 0.05)
    # Refit on contiguous blocks of transition pairs, never join two independent paths.
    rng = np.random.default_rng(104729)
    bs = []
    for _ in range(20):
        k = (rng.integers(540, size=(100, 13, 1)) + np.arange(42)).reshape(100, -1)[:, :540] % 540
        a = fit[k]
        a = a - a.mean(1, keepdims=True)
        bs.extend((a * fit[k + 1]).sum(1) / (a * a).sum(1))
    lo, hi = np.quantile(bs, [0.025, 0.975])
    result.update(b_interval=[float(lo), float(hi)], guard=bool(0 < lo < hi < 1))
    return result
