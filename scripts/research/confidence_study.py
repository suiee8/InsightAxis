"""Offline plan-level walk-forward study. No order, registration or live model writes."""

import json
from collections import Counter, defaultdict, deque
from datetime import date

import numpy as np
from confidence_data import ENGINE, NEW, OLD, OUT, TFS, build, replay, source
from dukascopy_history import METALS, check_manifest, digest, months, read
from insightaxis_api.ledger.adaptive_model import eligible_structure, target_cost_share
from insightaxis_api.ledger.learning_calibration import fit_logistic, sigmoid
from insightaxis_api.ledger.resolve import resolve_plan
from insightaxis_api.ledger.risk import FEE_BPS, SLIPPAGE_BPS
from quant_archive import DAY, INTERVALS, epoch

COST = (FEE_BPS + SLIPPAGE_BPS) / 10000
RISK = 0.0025
OLD_STEP = {"5m": 36, "15m": 12, "1h": 4, "4h": 1}
NAMES = ("engine", "cost_filter", "confidence", "adaptive")


def spot_priors():
    # Estimate only a direction prior from spot midquotes. Never invent highs or lows.
    parts = {s: [read(s, t) for t, _ in months()] for s in METALS}
    check_manifest([p[2] for group in parts.values() for p in group])
    priors = {}
    for symbol, records in parts.items():
        t, p = [np.concatenate([r[i] for r in records]) for i in (0, 1)]
        returns = np.diff(p)
        good = (t[2:] - t[:-2] == 1800000) & (returns[1:] != 0)
        key = (t[2:] % DAY // 14400000) * 2 + (returns[:-1] > 0)
        n = np.bincount(key[good], minlength=12)
        up = np.bincount(key[good & (returns[1:] > 0)], minlength=12)
        priors[symbol + "T"] = (up + 10) / (n + 20)
    return priors


def settle(plan, path, step, events):
    """Conservative fills and funding when the exit tick order is unknown."""
    side = 1 if plan["side"] == "long" else -1
    entry, stop, tp = float(path[0, 1]), plan["stop"], plan["target1"]
    risk = side * (entry - stop)
    if risk <= 0 or (tp - entry) * side <= 0:
        return None
    start = int(path[0, 0])
    res = resolve_plan(
        side=plan["side"],
        entry=entry,
        stop=stop,
        target1=tp,
        invalidation=plan["invalidation"],
        created_at=start,
        tf_ms=step,
        ts=path[:, 0],
        o=path[:, 1],
        h=path[:, 2],
        low=path[:, 3],
        c=path[:, 4],
        horizon_bars=len(path),
    )
    end = res.exit_ts + step
    carry = 0.0
    uncertain = False
    for t, rate, mark in events:
        if start < t < end:
            amount = -side * rate * mark
            if res.exit_ts < t and res.outcome in ("tp", "sl"):
                uncertain |= amount != 0
                amount = min(amount, 0)
            carry += amount
    gross = side * (res.exit_price - entry)
    costs = COST * (entry + res.exit_price)
    # Cap exposure at 1x, and include projected exit costs in planned risk.
    units = min(1 / entry, RISK / (risk + COST * (entry + stop)))
    return {
        "start": start,
        "end": end,
        "entry": entry,
        "exit": res.outcome,
        "price": res.exit_price,
        "ambiguous": res.ambiguous,
        "uncertain": uncertain,
        "gross": gross * units,
        "cost": costs * units,
        "carry": carry * units,
        "net": (gross + carry - costs) * units,
        "stress": (gross + carry - 2 * costs) * units,
    }


def proposals(symbol, tf, series, decisions, funding, prior, horizon):
    bars = series[tf]
    step = INTERVALS[tf]
    pending = deque()
    memory = defaultdict(lambda: deque(maxlen=60))
    next_slot = 0
    for d in decisions:
        p = d["plan"]
        if not p or (not symbol.startswith("XA") and p["side"] == "short"):
            continue
        t = d["createdAt"]
        i = (t - int(bars[0, 0])) // step
        if i + 1 + horizon > len(bars):
            break
        while pending and pending[0][0] <= t:
            _, key, loss = pending.popleft()
            memory[key].append(loss)
        sign = 1 if p["side"] == "long" else -1
        past = bars[i - 21 : i]
        close = past[:, 4]
        tr = np.maximum(past[1:, 2], close[:-1]) - np.minimum(past[1:, 3], close[:-1])
        atr = float(tr[-14:].mean())
        if atr <= 0:
            continue
        move = sign * (close[-1] - close[0])
        trend = move / max(1e-10, np.abs(np.diff(close)).sum())
        group = (sign, trend >= 0, "break" in d["setup"].lower())
        history = memory[group]
        prior_loss = (sum(history) + 5) / (len(history) + 10)
        risk = sign * (p["entry"] - p["stop"])
        if risk <= 0:
            raise ValueError("Invalid plan")
        fifteen = series["15m"]
        j = int((t - fifteen[0, 0]) // 900000)
        idx = int(t % DAY // 14400000) * 2 + int(fifteen[j - 1, 4] > fifteen[j - 2, 4])
        bias = sign * (prior[idx] - 0.5) if prior is not None else 0
        x = [
            d["confidenceScore"] / 100,
            sign,
            trend,
            move / atr,
            atr / close[-1],
            risk / atr,
            np.log1p(past[-1, 5] / max(1e-10, past[:-1, 5].mean())),
            sign * (2 * past[-5:, 6].sum() / max(1e-10, past[-5:, 5].sum()) - 1),
            tr[-1] / atr,
            prior_loss,
            bias,
            int(group[-1]),
            int(symbol in ("BTCUSDT", "XAUUSDT")),
            *[int(tf == v) for v in TFS],
        ]
        # No entry on the decision close or the already opening bar.
        path = bars[i + 1 : i + 1 + horizon]
        ready = int(path[-1, 0]) + step
        plans = [p]
        if sign * (p["target1"] - p["entry"]) > 2 * risk:
            plans.append(p | {"target1": round(p["entry"] + sign * 2 * risk, 2)})
        arms = []
        for plan in plans:
            room = sign * (plan["target1"] - plan["entry"])
            drag = target_cost_share(plan)
            result = settle(plan, path, step, funding)
            arms.append(
                {
                    "x": x + [min(room / risk, 10), min(drag, 5)],
                    "plan": plan,
                    "result": result,
                    "clean": eligible_structure(plan, atr),
                }
            )
        original = arms[0]["result"]
        # Outcomes enter memory only after a full non-overlapping horizon.
        if t >= next_slot and original:
            next_slot = ready
            if not original["ambiguous"] and not original["uncertain"]:
                pending.append((ready, group, int(original["net"] < 0)))
        yield {
            "t": t,
            "ready": ready,
            "symbol": symbol,
            "tf": tf,
            "arms": arms,
            "recurring": len(history) >= 10 and prior_loss >= 0.65,
            "setup": d["setup"],
            "similar": len(history),
            "prior_loss": prior_loss,
        }


def examples(rows):
    return [
        a
        for row in rows
        for a in row["arms"]
        if a["result"] and not a["result"]["ambiguous"] and not a["result"]["uncertain"]
    ]


def train(rows, cutoff, calibration_days):
    # Fit and calibration labels must be complete before the next period.
    split = cutoff - calibration_days * DAY
    train_arms = examples(r for r in rows if r["ready"] <= split - DAY)
    cal = examples(r for r in rows if r["t"] >= split and r["ready"] <= cutoff - DAY)
    if len(train_arms) < 30 or len(cal) < 30:
        return None
    x = np.array([a["x"] for a in train_arms])
    mu = x.mean(0)
    sd = np.maximum(x.std(0), 1e-6)

    def design(arms):
        return np.clip((np.array([a["x"] for a in arms]) - mu) / sd, -5, 5)

    def labels(arms):
        return np.array([a["result"]["exit"] == "tp" for a in arms], dtype=float)

    if min(len(set(labels(a))) for a in (train_arms, cal)) < 2:
        return None
    z = design(train_arms)
    beta = fit_logistic(z, labels(train_arms), 10)
    pred = beta[0] + design(cal) @ beta[1:]
    platt = fit_logistic(pred[:, None], labels(cal), 1)
    y = np.array([a["result"]["stress"] / RISK for a in train_arms])
    linear = np.linalg.solve(z.T @ z + 10 * np.eye(z.shape[1]), z.T @ (y - y.mean()))
    return {
        "mu": mu,
        "sd": sd,
        "beta": beta,
        "platt": platt,
        "linear": linear,
        "mean": y.mean(),
        "train": len(train_arms),
        "calibration": len(cal),
    }


def estimate(model, arm):
    z = np.clip((arm["x"] - model["mu"]) / model["sd"], -5, 5)
    beta = model["beta"]
    a, b = model["platt"]
    probability = float(sigmoid(a + b * (beta[0] + z @ beta[1:])))
    return probability, float(model["mean"] + z @ model["linear"])


def choice(row, mode, model):
    if mode == "engine":
        return 0
    if mode == "cost_filter":
        return 0 if row["arms"][0]["clean"] else None
    if (
        model is None
        or model["platt"][1] <= 0
        or (mode == "adaptive" and row["recurring"])
    ):
        return None
    eligible = []
    for k, arm in enumerate(row["arms"]):
        probability, value = estimate(model, arm)
        if arm["clean"] and probability >= 0.55 and value > 0:
            eligible.append((value, probability, k))
    return max(eligible)[2] if eligible else None


def summarize(trades):
    def curve(key):
        return np.cumprod([1.0] + [1 + r[key] for r in trades])

    equity = curve("net")
    profit = sum(max(0, r["net"]) for r in trades)
    loss = -sum(min(0, r["net"]) for r in trades)
    causes = Counter()
    for trade in trades:
        if trade["net"] < 0:
            if trade["gross"] >= 0:
                causes["costs_or_funding"] += 1
            else:
                causes[trade["exit"]] += 1
    return {
        "trades": len(trades),
        "net_pct": 100 * (equity[-1] - 1),
        "gross_pct": 100 * (curve("gross")[-1] - 1),
        "double_cost_pct": 100 * (curve("stress")[-1] - 1),
        "drawdown_pct": 100 * max(1 - equity / np.maximum.accumulate(equity)),
        "net_win_pct": 100 * sum(r["net"] > 0 for r in trades) / len(trades)
        if trades
        else None,
        "profit_factor": profit / loss if loss else None,
        "loss_reasons": dict(causes),
        "tp": sum(r["exit"] == "tp" for r in trades),
        "ambiguous": sum(r["ambiguous"] for r in trades),
        "funding_uncertain": sum(r["uncertain"] for r in trades),
    }


def simulate(rows, models, mode):
    next_free = 0
    trades = []
    for row in rows:
        if row["t"] < next_free:
            continue
        model = next(m for cutoff, m in reversed(models) if cutoff <= row["t"])
        k = choice(row, mode, model)
        if k is None:
            continue
        arm = row["arms"][k]
        fill = arm["result"]
        if fill is None:
            continue
        p, value = estimate(model, arm) if model is not None else (None, None)
        next_free = fill["end"]
        trades.append(
            fill
            | {
                "decision": row["t"],
                "setup": row["setup"],
                "plan": arm["plan"],
                "similar": row["similar"],
                "prior_loss": row["prior_loss"],
                "probability": p,
                "expected_stress_r": value,
            }
        )
    return trades


def evaluate(dataset, market, horizon, era):
    start = epoch(date(2024, 11, 1) if era == OLD else date(2026, 11, 25))
    until = epoch(era[1])
    refits = range(start, until, 28 * DAY if era == OLD else 7 * DAY)
    rows = [r for group in dataset.values() for r in group]
    models = [
        (t, train(rows, t, 28 if era == OLD else 7))
        for t in refits
        if until - t >= 2 * DAY
    ]
    model_stats = [
        {
            "at": t,
            "train": m["train"],
            "calibration": m["calibration"],
            "calibration_slope": m["platt"][1],
        }
        if m
        else {"at": t, "unavailable": True}
        for t, m in models
    ]
    scores = {}
    audit = {}
    for (s, tf), group in dataset.items():
        scope = s + "/" + tf
        sample = [r for r in group if start <= r["t"] and r["ready"] <= until]
        scores[scope] = {"plans": len(sample)}
        audit[scope] = {}
        for mode in NAMES:
            trades = simulate(sample, models, mode)
            scores[scope][mode] = summarize(trades)
            audit[scope][mode] = trades
        print(
            market,
            horizon,
            scope,
            *(
                f"{mode}={scores[scope][mode]['trades']}/{scores[scope][mode]['net_pct']:.3f}"
                for mode in NAMES
            ),
            flush=True,
        )
    file = OUT / f"{market}-{horizon}-trades.json"
    file.write_text(json.dumps(audit, allow_nan=False))
    return {
        "refits": model_stats,
        "windows": scores,
        "trades_sha256": digest(file.read_bytes()),
    }


def study(symbols, era, name, priors):
    datasets = {12: {}, 48: {}}
    manifest = {}
    for s in symbols:
        series, meta = source(s, era)
        manifest[s] = meta | {"replays": {}}
        for tf in TFS:
            stride = OLD_STEP[tf] if era == OLD else (3 if tf == "5m" else 1)
            data = replay(s, tf, series[tf], stride)
            manifest[s]["replays"][tf] = {
                "input": data["receipt"],
                "engine": data["engine"],
                "decisions": len(data["decisions"]),
                "stride": stride,
            }
            for h, dataset in datasets.items():
                dataset[s, tf] = list(
                    proposals(
                        s,
                        tf,
                        series,
                        data["decisions"],
                        meta["funding"],
                        priors.get(s),
                        h,
                    )
                )
    result = {h: evaluate(dataset, name, h, era) for h, dataset in datasets.items()}
    (OUT / f"{name}.json").write_text(
        json.dumps(
            {
                "inputs": manifest,
                "results": result,
                "bundle_sha256": digest(ENGINE.read_bytes()),
            },
            indent=2,
            allow_nan=False,
        )
    )


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--study", choices=["metals", "crypto", "earlier", "all"], default="all"
    )
    job = cli.parse_args().study
    build()
    if job in ("metals", "all"):
        study(("XAUUSDT", "XAGUSDT"), NEW, "metals", spot_priors())
    if job in ("crypto", "all"):
        study(("BTCUSDT", "ETHUSDT"), NEW, "crypto", {})
    if job in ("earlier", "all"):
        study(("BTCUSDT", "ETHUSDT"), OLD, "earlier", {})
