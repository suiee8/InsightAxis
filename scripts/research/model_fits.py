"""Numerical kernels for the approved Phase 23 trials. Never imported by Analyze."""

from __future__ import annotations

import numpy as np

SEED = 104729
QUANTILES = (0.1, 0.25, 0.5, 0.75, 0.9)


def garch(train, observed, asymmetric=False):
    from arch.univariate import GARCH, ZeroMean

    # Scaling is a numerical retry only. Keep the conditional state causal outside fit.
    for scale in (1.0, float(np.std(train))):
        if scale <= 0:
            break
        spec = ZeroMean(train / scale, volatility=GARCH(p=1, o=int(asymmetric), q=1), rescale=False)
        fit = spec.fit(disp="off", show_warning=False)
        if not fit.convergence_flag:
            break
    if fit.convergence_flag or scale <= 0:
        raise ValueError("garch_nonconvergence")
    p = fit.params
    omega = float(p["omega"]) * scale**2
    alpha, beta, gamma = p["alpha[1]"], p["beta[1]"], p.get("gamma[1]", 0.0)
    persistence = alpha + beta + 0.5 * gamma
    if persistence >= 0.995:
        raise ValueError("nonstationary_variance")
    v = (fit.conditional_volatility[-1] * scale) ** 2
    rows = []
    for r in np.r_[train[-1], observed]:
        v = omega + (alpha + gamma * (r < 0)) * r * r + beta * v
        if not np.isfinite(v) or v <= 0:
            raise ValueError("invalid_variance")
        week = term = v
        for _ in range(6):
            term = omega + persistence * term
            week += term
        rows.append([v, week])
    return np.array(rows), float(persistence)


def har(rv, end, origins, horizon):
    # Origin i predicts RV[i:i+h] with information through i-1.
    def features(i):
        return [1.0, *(rv[i - w : i].mean() for w in (1, 5, 22))]

    t = range(end - horizon - 364, end - horizon + 1)
    if t.start < 22:
        raise ValueError("short_HAR")
    fit, _, rank, _ = np.linalg.lstsq(
        [features(i) for i in t], [rv[i : i + horizon].sum() for i in t], rcond=None
    )
    if rank != 4:
        raise ValueError("singular_HAR")
    return np.array([features(i) for i in origins]) @ fit


def hmm_fit(x, states):
    from hmmlearn.hmm import GaussianHMM

    center, scale = x.mean(0), x.std(0)
    if np.any(scale <= 0):
        raise ValueError("constant_feature")
    model = GaussianHMM(n_components=states, covariance_type="diag", n_iter=60, random_state=SEED).fit(
        (x - center) / scale
    )
    hist = model.monitor_.history
    order = np.argsort(model.means_[:, 1])
    var = np.diagonal(model.covars_, axis1=1, axis2=2)[order]
    if len(hist) < 2 or not -1e-5 <= hist[-1] - hist[-2] < model.tol or np.min(var) <= 1e-6:
        raise ValueError("unstable_hmm")
    return (
        model.startprob_[order],
        model.transmat_[order][:, order],
        model.means_[order] * scale + center,
        var * scale**2,
    )


def density(x, mean, var):
    return -0.5 * np.sum(np.log(2 * np.pi * var) + (x - mean) ** 2 / var, axis=-1)


def filtered(params, x):
    from scipy.special import logsumexp

    prior, transition, means, var = params
    result = []
    for obs in x:
        joint = np.log(np.maximum(1e-300, prior)) + density(obs, means, var)
        score = logsumexp(joint)
        post = np.exp(joint - score)
        result.append((float(score), post))
        prior = post @ transition
    return result


def ou(x):
    alpha, b = np.linalg.lstsq(np.column_stack((np.ones(len(x) - 1), x[:-1])), x[1:], rcond=None)[0]
    if not 0 < b < 1:
        raise ValueError("nonreverting_ratio")
    return alpha / (1 - b), b, -np.log(2) / np.log(b)


def factor(x, equal=False):
    if x.shape != (540, 14) or np.any(x.std(0) == 0):
        raise ValueError("incomplete_universe")
    scale = x.std(0)
    z = (x - x.mean(0)) / scale
    if np.linalg.matrix_rank(z) != x.shape[1]:
        raise ValueError("rank_loss")
    direction = (
        np.ones(x.shape[1]) / np.sqrt(x.shape[1]) if equal else np.linalg.svd(z, full_matrices=False)[2][0]
    )
    if direction[0] < 0:
        direction *= -1
    scores = z @ direction
    beta = scores @ z / (scores @ scores)
    residual = (x - x.mean(0) - np.outer(scores, beta * scale)).var(0)
    cov = np.outer(beta * scale, beta * scale) * scores.var() + np.diag(residual)
    return cov, direction, scores.var() / z.shape[1], np.sqrt(residual)


def quantiles(x, y, test):
    from sklearn.linear_model import QuantileRegressor

    scale = x.std(0)
    if np.any(scale <= 0):
        raise ValueError("degenerate_quantile_features")
    norm, query = (x - x.mean(0)) / scale, (test - x.mean(0)) / scale
    return np.column_stack(
        [
            QuantileRegressor(quantile=q, alpha=0.001, solver="highs", solver_options={"time_limit": 30.0})
            .fit(norm, y)
            .predict(query)
            for q in QUANTILES
        ]
    )


def classifier(x, y, calibration, labels, query, kind):
    from scipy.optimize import minimize
    from scipy.special import expit

    if x.shape[1] > 12 or min(len(np.unique(y)), len(np.unique(labels))) < 2:
        raise ValueError("unsupported_classifier")
    if kind == "simple":
        x, calibration, query = x[:, :2], calibration[:, :2], query[:, :2]
    center, scale = x.mean(0), x.std(0)
    if np.any(scale <= 0):
        raise ValueError("constant_classifier_feature")
    x, calibration, query = [(a - center) / scale for a in (x, calibration, query)]

    def logistic(a, b, signs):
        design = np.column_stack((np.ones(len(a)), a))

        def objective(w):
            t = design @ w
            return (
                np.sum(np.logaddexp(0.0, t) - b * t) + 0.5 * w[1:] @ w[1:],
                design.T @ (expit(t) - b) + np.r_[0.0, w[1:]],
            )

        bounds = [(None, None)] * design.shape[1]
        if signs:
            bounds[1:3] = [(None, 0.0), (0.0, None)]
        fit = minimize(objective, np.zeros(design.shape[1]), bounds=bounds, jac=True, method="L-BFGS-B")
        if not fit.success:
            raise ValueError("logistic_nonconvergence")
        return fit.x

    if kind == "boost":
        from sklearn.ensemble import HistGradientBoostingClassifier

        tree = HistGradientBoostingClassifier(
            max_leaf_nodes=7,
            max_iter=50,
            learning_rate=0.05,
            l2_regularization=1.0,
            min_samples_leaf=20,
            random_state=SEED,
            early_stopping=False,
            monotonic_cst=[-1, 1] + [0] * (x.shape[1] - 2),
        ).fit(x, y)
        if np.any((query[:, :2] < x[:, :2].min(0)) | (query[:, :2] > x[:, :2].max(0))):
            raise ValueError("unsupported_geometry")
        raw = tree.decision_function
    else:
        w = logistic(x, y, kind != "simple")

        def raw(a):
            return w[0] + a @ w[1:]

    offset, slope = logistic(raw(calibration)[:, None], labels, False)
    if slope <= 0:
        raise ValueError("uncalibratable")
    return expit(offset + slope * raw(query))
