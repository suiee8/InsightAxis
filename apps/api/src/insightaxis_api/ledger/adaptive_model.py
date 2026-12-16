"""Local, serializable prediction models and paired forward comparisons."""

import numpy as np

from ..market_scope import MARKETS
from .learning_calibration import DAY_MS, EMBARGO_MS, fit_logistic, sigmoid
from .shadow_policy import STUDY, deflated_sharpe
from .temporal_risk import BLOCK_DAYS, BOOTSTRAP_SEED

SYMBOLS = [m["symbol"] for m in MARKETS]
BASE = "original"


def features(d, p):
    a = d["champion"]
    s = 1 if a["side"] == "long" else -1
    c = d["context"]
    vol = d["volatility"] or 0
    trend = s * d["trend"]
    return [
        d["confidence"],
        d.get("prior_loss", 0.5) if d.get("similar", 0) >= 30 else 0.5,
        d.get("opposite_success", 0.5),
        vol,
        trend,
        trend * vol,
        s * d["market_return"],
        d["volume_ratio"],
        s * (c.get("taker_imbalance") or 0),
        s * (c.get("funding_pct") or 0),
        int(c.get("higher") == a["side"]),
        int(c.get("higher") in ("long", "short") and c["higher"] != a["side"]),
        int("break" in str(c.get("setup")).lower()),
        s,
        abs(p["entry"] - p["stop"]) / p["entry"],
        p["rr1"],
        (p["entry"] - a["entry"]) * s / abs(a["entry"] - a["stop"]),
        *[int(d["symbol"] == symbol) for symbol in SYMBOLS],
        *[int(d["as_of"] % DAY_MS // (DAY_MS // 3) == i) for i in range(3)],
    ]


def examples(rows):
    for r in rows:
        for k, p in r["plans"].items():
            arm = r["results"][k]
            if k != "opposite" and arm["acted"] and not arm.get("ambiguous") and arm["funding_r"] is not None:
                yield features(r["data"], p), [int(arm["net_r"] < 0), int(arm["exit"] == "tp"), arm["net_r"]]


def folds(rows):
    validation = rows[-30:]
    cutoff = min((r["data"]["first_at"] for r in validation), default=0)
    before = [r for r in rows if max(r["end"], r["settled"]) + EMBARGO_MS <= cutoff]
    calibration = before[-60:]
    cutoff = min((r["data"]["first_at"] for r in calibration), default=0)
    training = [r for r in before if max(r["end"], r["settled"]) + EMBARGO_MS <= cutoff]
    return training, calibration, validation


def boost(x, y):
    # Least-squares gradient boosting with depth-one regression trees.
    pred = np.zeros_like(y, dtype=float)
    trees = []
    splits = [
        (j, float(t), x[:, j] <= t)
        for j in range(x.shape[1])
        for t in np.unique(np.quantile(x[:, j], [0.2, 0.4, 0.6, 0.8]))
    ]
    splits = [v for v in splits if min(v[2].sum(), (~v[2]).sum()) >= 30]
    for _ in range(24):
        residual = y - pred
        best = None
        for j, t, mask in splits:
            left, right = residual[mask].mean(), residual[~mask].mean()
            gain = mask.sum() * left**2 + (~mask).sum() * right**2
            if best is None or gain > best[0]:
                best = (gain, j, t, float(0.15 * left), float(0.15 * right), mask)
        if best is None:
            break
        _, j, t, a, b, mask = best
        trees.append([j, t, a, b])
        pred += np.where(mask, a, b)
    return trees


def raw(model, x):
    z = (np.asarray(x) - model["mean"]) / model["scale"]
    if "trees" in model:
        return np.column_stack(
            [
                sum((np.where(z[:, j] <= t, a, b) for j, t, a, b in trees), np.zeros(len(z)))
                for trees in model["trees"]
            ]
        )
    return np.column_stack((np.ones(len(z)), z)) @ np.asarray(model["weights"]).T


def train(training, calibration, tree=False):
    x, y = map(np.asarray, zip(*examples(training), strict=True))
    cx, cy = map(np.asarray, zip(*examples(calibration), strict=True))
    if any(len(set(col)) < 2 for col in [y[:, 0], cy[:, 0], y[:, 1], cy[:, 1]]):
        return None
    m = {"mean": x.mean(0).tolist(), "scale": np.maximum(x.std(0), 1e-6).tolist(), "threshold": 0.2}
    z = (x - m["mean"]) / m["scale"]
    if tree:
        m["trees"] = [boost(z, col) for col in y.T]
    else:
        design = np.column_stack((np.ones(len(z)), z))
        ridge = np.linalg.solve(design.T @ design + np.eye(design.shape[1]), design.T @ y[:, 2])
        m["weights"] = [fit_logistic(z, col, 2).tolist() for col in y.T[:2]] + [ridge.tolist()]
    pred = raw(m, cx)
    m["cal"] = [fit_logistic(pred[:, i : i + 1], cy[:, i], 1).tolist() for i in range(2)]
    return m


def decide(d, plans, m):
    if not m:
        return {"choice": "original", "action": "unvalidated"}
    names = [k for k in plans if k != "opposite"]
    scores = {}
    for k, v in zip(names, raw(m, [features(d, plans[k]) for k in names]), strict=True):
        loss, target = [float(sigmoid(a + b * v[i])) for i, (a, b) in enumerate(m["cal"])]
        scores[k] = {"loss": loss, "target": target, "expected": float(v[2])}
    base = scores["original"]["loss"]
    allowed = [
        k
        for k, q in scores.items()
        if base <= m.get("reject", 0.3) and q["loss"] < m["threshold"] and q["expected"] > 0
    ]
    key = min(allowed, key=lambda k: (scores[k]["loss"], -scores[k]["expected"]), default="skip")
    return {
        "choice": key,
        "action": {"skip": "rejected", "original": "accepted"}.get(key, "adjusted"),
        "originalLoss": base,
        **scores.get(key, scores["original"]),
    }


def compare(rows, trials):
    # Each record holds the two decisions frozen before the first forward bar.
    a, b = [], []
    for r in rows:
        for group, key in [(a, "active"), (b, "candidate")]:
            group.append(r["results"][r[key]["choice"]])
    counts = [sum(x["acted"] for x in group) for group in (a, b)]
    report = {"acted": counts, "pass": False}
    if min(counts) < 100:
        return report
    returns = np.array([[x["net_r"] for x in group] for group in (a, b)])
    stress = np.array([[x["stress_r"] for x in group] for group in (a, b)])

    def dd(v):
        curve = np.cumsum(np.r_[0, v])
        return float((np.maximum.accumulate(curve) - curve).max())

    blocks = {}
    for i, r in enumerate(rows):
        cell = blocks.setdefault(r["start"] // (DAY_MS * BLOCK_DAYS), np.zeros(4))
        cell += [a[i]["acted"], a[i]["net_r"] < 0, b[i]["acted"], b[i]["net_r"] < 0]
    if len(blocks) < 8:
        return report
    matrix = np.stack(list(blocks.values()))
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    samples = np.vstack(
        [matrix[rng.integers(len(matrix), size=(100, len(matrix)))].sum(1) for _ in range(20)]
    )
    samples = samples[(samples[:, 0] > 0) & (samples[:, 2] > 0)]
    if len(samples) < 1900:
        return report
    low, high = np.quantile(samples[:, 3] / samples[:, 2] - samples[:, 1] / samples[:, 0], [0.025, 0.975])
    report.update(interval=[float(low), float(high)])
    if "loss" not in next(r["candidate"] for r, x in zip(rows, b, strict=True) if x["acted"]):
        return report
    errors = [
        r["candidate"]["loss"] - int(x["net_r"] < 0) for r, x in zip(rows, b, strict=True) if x["acted"]
    ]
    target_errors = [
        r["candidate"]["target"] - int(x.get("exit") == "tp")
        for r, x in zip(rows, b, strict=True)
        if x["acted"] and "target" in r["candidate"]
    ]
    dsr = deflated_sharpe(returns[1], list(returns), max(2, trials))
    coverage = {}
    participation = []
    for symbol in SYMBOLS:
        idx = [i for i, r in enumerate(rows) if r["symbol"] == symbol]
        participation.append(sum(b[i]["acted"] for i in idx))
        coverage[symbol] = (
            sum(b[i]["acted"] for i in idx) >= 30 and sum(b[i]["net_r"] - a[i]["net_r"] for i in idx) > 0
        )
    report["market_counts"] = dict(zip(SYMBOLS, participation, strict=True))
    if min(participation) < STUDY["promotion"]["minimum_each_market"]:
        return report
    gates = {
        "lower_loss": bool(high < 0),
        "profit": bool(returns[1].mean() > 0 and stress[1].mean() > max(0, stress[0].mean())),
        "drawdown": dd(returns[1]) <= dd(returns[0]),
        "calibration": bool(
            abs(np.mean(errors)) <= 0.05
            and len(target_errors) == counts[1]
            and abs(np.mean(target_errors)) <= 0.05
        ),
        "coverage": min(participation) >= STUDY["promotion"]["minimum_each_market"]
        and sum(bool(v) for v in coverage.values()) >= STUDY["promotion"]["markets_with_gain"],
        "multiple_testing": bool(dsr is not None and dsr >= 0.95),
    }
    return report | {"gates": gates, "pass": all(gates.values())}
