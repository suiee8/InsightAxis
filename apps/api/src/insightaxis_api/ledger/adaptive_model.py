"""Local, serializable prediction models and paired forward comparisons."""

import numpy as np

from ..market_scope import MARKETS
from .learning_calibration import DAY_MS, EMBARGO_MS, fit_logistic, sigmoid
from .risk import FEE_BPS, SLIPPAGE_BPS
from .shadow_policy import STUDY, deflated_sharpe
from .temporal_risk import BLOCK_DAYS, BOOTSTRAP_SEED

SYMBOLS = [m["symbol"] for m in MARKETS]
BASE = "original"


def target_cost_share(plan):
    entry, target = plan["entry"], plan["target1"]
    friction = (FEE_BPS + SLIPPAGE_BPS) / 10000 * (entry + target)
    return friction / max(1e-12, abs(target - entry))


def eligible_structure(plan, atr):
    """A candidate may veto expensive or poorly spaced entries, never change side."""
    if not atr or atr <= 0:
        return False
    sign = 1 if plan["side"] == "long" else -1
    risk = sign * (plan["entry"] - plan["stop"])
    room = sign * (plan["target1"] - plan["entry"])
    return bool(0.5 * atr <= risk <= 5 * atr and room >= risk and target_cost_share(plan) <= 1 / 3)


def features(d, p, *, loss_context=False):
    a = d["champion"]
    s = 1 if a["side"] == "long" else -1
    c = d["context"]
    vol = d["volatility"] or 0
    trend = s * d["trend"]
    values = [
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
    if loss_context:
        # The snapshot is frozen at capture. Never derive features from this plan's outcome.
        history = d.get("loss_context") or {}
        n = history.get("n", 0)
        values.extend(
            [
                min(5.0, target_cost_share(p)),
                int(n >= 30),
                history.get("cost_losses", 0) / n if n >= 30 else 0.0,
                history.get("recovered_stops", 0) / n if n >= 30 else 0.0,
                history.get("expired_losses", 0) / n if n >= 30 else 0.0,
            ]
        )
    return values


def examples(rows, *, loss_context=False):
    for r in rows:
        for k, p in r["plans"].items():
            arm = r["results"][k]
            if k != "opposite" and arm["acted"] and not arm.get("ambiguous") and arm["funding_r"] is not None:
                yield (
                    features(r["data"], p, loss_context=loss_context),
                    [int(arm["net_r"] < 0), int(arm["exit"] == "tp"), arm["net_r"]],
                )


def folds(rows):
    validation = rows[-30:]
    cutoff = min((r["data"]["first_at"] for r in validation), default=0)
    before = [r for r in rows if max(r["end"], r["settled"]) + EMBARGO_MS <= cutoff]
    calibration = before[-60:]
    cutoff = min((r["data"]["first_at"] for r in calibration), default=0)
    training = [r for r in before if max(r["end"], r["settled"]) + EMBARGO_MS <= cutoff]
    return training, calibration, validation


def split_masks(x):
    # Least-squares gradient boosting with depth-one regression trees.
    for j in range(x.shape[1]):
        for threshold in np.unique(np.quantile(x[:, j], [0.2, 0.4, 0.6, 0.8])):
            mask = x[:, j] <= threshold
            count = int(mask.sum())
            if min(count, len(x) - count) >= 30:
                yield j, float(threshold), mask, count


def boost(splits, y):
    pred = np.zeros_like(y, dtype=float)
    trees = []
    for _ in range(24):
        residual = y - pred
        best = None
        for j, t, mask, count in splits:
            left, right = residual[mask].mean(), residual[~mask].mean()
            gain = count * left**2 + (len(y) - count) * right**2
            if best is None or gain > best[0]:
                best = (gain, j, t, float(0.15 * left), float(0.15 * right), mask)
        if best is None:
            break
        _, j, t, a, b, mask = best
        trees.append([j, t, a, b])
        pred += np.where(mask, a, b)
    return trees


def normalize(model, x):
    z = (np.asarray(x) - model["mean"]) / model["scale"]
    # A previously constant history count can change after the 30th observation.
    return np.clip(z, -5, 5) if model.get("loss_context") else z


def raw(model, x):
    z = normalize(model, x)
    if "trees" in model:
        return np.column_stack(
            [
                sum((np.where(z[:, j] <= t, a, b) for j, t, a, b in trees), np.zeros(len(z)))
                for trees in model["trees"]
            ]
        )
    return np.column_stack((np.ones(len(z)), z)) @ np.asarray(model["weights"]).T


def train(training, calibration, tree=False, *, loss_context=False):
    x, y = map(np.asarray, zip(*examples(training, loss_context=loss_context), strict=True))
    cx, cy = map(np.asarray, zip(*examples(calibration, loss_context=loss_context), strict=True))
    if any(len(set(col)) < 2 for col in [y[:, 0], cy[:, 0], y[:, 1], cy[:, 1]]):
        return None
    m = {"mean": x.mean(0).tolist(), "scale": np.maximum(x.std(0), 1e-6).tolist(), "threshold": 0.2}
    if loss_context:
        m["loss_context"] = True
    z = normalize(m, x)
    if tree:
        splits = list(split_masks(z))
        m["trees"] = [boost(splits, col) for col in y.T]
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
    vectors = [features(d, plans[k], loss_context=m.get("loss_context", False)) for k in names]
    for k, v in zip(names, raw(m, vectors), strict=True):
        loss, target = [float(sigmoid(a + b * v[i])) for i, (a, b) in enumerate(m["cal"])]
        scores[k] = {"loss": loss, "target": target, "expected": float(v[2])}
    base = scores["original"]["loss"]
    allowed = [
        k
        for k, q in scores.items()
        if base <= m.get("reject", 0.3)
        and q["loss"] < m["threshold"]
        and q["expected"] > 0
        and (not m.get("loss_context") or eligible_structure(plans[k], d["context"].get("atr")))
    ]
    key = min(allowed, key=lambda k: (scores[k]["loss"], -scores[k]["expected"]), default="skip")
    return {
        "choice": key,
        "action": {"skip": "rejected", "original": "accepted"}.get(key, "adjusted"),
        "originalLoss": base,
        **scores.get(key, scores["original"]),
    }


def market_performance(indices, returns, stress):
    """Compare the same chronological opportunities, counting a skipped trade as cash."""
    middle = len(indices) // 2
    halves = (indices[:middle], indices[middle:])
    return {
        "active_net_r": float(returns[0, indices].sum()),
        "candidate_net_r": float(returns[1, indices].sum()),
        "active_stress_r": float(stress[0, indices].sum()),
        "candidate_stress_r": float(stress[1, indices].sum()),
        "half_net_r": [float(returns[1, part].sum()) for part in halves],
        "half_stress_r": [float(stress[1, part].sum()) for part in halves],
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
    markets = {}
    participation = []
    for symbol in SYMBOLS:
        idx = [i for i, r in enumerate(rows) if r["symbol"] == symbol]
        idx.sort(key=lambda i: rows[i]["start"])
        markets[symbol] = market_performance(idx, returns, stress)
        participation.append(sum(b[i]["acted"] for i in idx))
        coverage[symbol] = (
            sum(b[i]["acted"] for i in idx) >= 30 and sum(b[i]["net_r"] - a[i]["net_r"] for i in idx) > 0
        )
    report["market_counts"] = dict(zip(SYMBOLS, participation, strict=True))
    report["market_returns"] = markets
    if min(participation) < STUDY["promotion"]["minimum_each_market"]:
        return report
    gates = {
        "lower_loss": bool(high < 0),
        "profit": bool(
            returns[1].mean() > max(0, returns[0].mean()) and stress[1].mean() > max(0, stress[0].mean())
        ),
        "each_market_profitable": all(
            m["candidate_net_r"] > max(0, m["active_net_r"])
            and m["candidate_stress_r"] > max(0, m["active_stress_r"])
            for m in markets.values()
        ),
        "both_halves_profitable": all(
            min(*m["half_net_r"], *m["half_stress_r"]) > 0 for m in markets.values()
        ),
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
