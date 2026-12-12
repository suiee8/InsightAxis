"""Unconditional barriers on disjoint decision windows. Descriptive development evidence."""

import numpy as np
from insightaxis_api.ledger.perp_models import settle
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe
from model_metrics import DAY
from ma1_inventory import CUTOFF


def known(rows, t, max_age):
    j = np.searchsorted(rows[:, 0], t, side="right") - 1
    if j < 0 or t - rows[j, 0] > max_age:
        return None
    return float(rows[j, 1])


def funding(ctx, start, end):
    edge = start
    for a, b in ctx["ranges"]:
        if a <= edge < b:
            edge = b
        if edge >= end:
            break
    if edge < end:
        return None
    events = ctx["events"]
    lo, hi = np.searchsorted(events[:, 0], [start, end])
    eligible = events[lo:hi]
    if np.any(eligible[:, 2] <= 0):
        return None
    return eligible.tolist()


def opportunities(data, tf, ctx):
    import talib

    candle = Timeframe(tf)
    step = candle.ms
    a = talib.ATR(data[:, 2], data[:, 3], data[:, 4], timeperiod=14)
    for i in range(21, len(data) - 49, 49):
        decision = int(data[i, 0]) + step
        start = decision + step
        w = data[i + 2 : i + 50]
        if a[i] <= 0 or not np.isfinite(a[i]):
            continue
        bars = Bars(w[:, 0].astype(np.int64), *w[:, 1:7].T)
        yield (
            i,
            decision,
            start,
            float(a[i]),
            bars,
            funding(ctx, start, start + 48 * step),
        )


def resolve(row, tf, side, multiple):
    _, decision, start, risk, bars, events = row
    sign = 1 if side == "long" else -1
    price = float(bars.o[0])
    plan = {
        "side": side,
        "kind": "market",
        "entry": price,
        "stop": price - sign * risk,
        "target1": price + sign * risk * multiple,
    }
    if min(plan["stop"], plan["target1"]) <= 0:
        return None
    outcome = settle(plan, bars, start, Timeframe(tf), events)
    if not outcome or not outcome["acted"]:
        return None
    excursion = sign * (np.array([min(bars.l), max(bars.h)]) - price) / risk
    return (
        decision,
        float(outcome["exit"] == "tp"),
        -min(excursion),
        max(excursion),
        outcome["net_r"],
        outcome["stress_r"],
        float(outcome["ambiguous"]),
        outcome["cost_r"],
        outcome["funding_r"],
    )


def bootstrap(days, values):
    """Moving blocks of UTC days preserve intraday dependence and missing days."""
    days = np.asarray(days, dtype=int)
    width = int(days.max() - days.min() + 1)
    days = days - days.min()
    count = np.bincount(days, minlength=width)
    totals = np.bincount(days, weights=values, minlength=width)
    rng = np.random.default_rng(104729)
    draws = []
    for _ in range(20):
        starts = rng.integers(width, size=(100, (width + 6) // 7, 1))
        index = ((starts + np.arange(7)) % width).reshape(100, -1)[:, :width]
        n = count[index].sum(1)
        draws.extend(totals[index].sum(1)[n > 0] / n[n > 0])
    if len(draws) != 2000:
        return None
    return np.quantile(draws, [0.025, 0.975]).tolist()


def summarize(rows):
    if not rows:
        return dict(reason="no complete windows", n=0)
    a = np.asarray(rows, dtype=float)
    days = a[:, 0] // DAY
    valid = (a[:, 6] == 0) & np.isfinite(a[:, 4])
    clean = a[valid]
    q = [0.1, 0.25, 0.5, 0.75, 0.9]
    result = dict(
        n=len(a),
        start=int(a[0, 0]),
        last=int(a[-1, 0]),
        matched=len(clean),
        probability=float(a[:, 1].mean()),
        ambiguous=int(a[:, 6].sum()),
        missingFunding=int(np.isnan(a[:, 4]).sum()),
        mae=np.quantile(a[:, 2], q).tolist(),
        mfe=np.quantile(a[:, 3], q).tolist(),
        reason="descriptive only, no paired policy replay",
    )
    if len(np.unique(days)) >= 30:
        result["interval"] = bootstrap(days, a[:, 1])
        result["maeMean95"] = bootstrap(days, a[:, 2])
        result["mfeMean95"] = bootstrap(days, a[:, 3])
    if len(clean) >= 30 and len(np.unique(days[valid])) >= 30:
        result.update(
            expected=float(clean[:, 4].mean()),
            bound=bootstrap(days[valid], clean[:, 4]),
            stress=float(clean[:, 5].mean()),
            cost=float(clean[:, 7].mean()),
            carry=float(clean[:, 8].mean()),
            matchedProbability=float(clean[:, 1].mean()),
        )
    else:
        result["reason"] = "fewer than 30 comparable days"
    return result


def empirical(data, tf, ctx, side, multiple, width):
    start = CUTOFF - 3 * width * DAY
    rows = []
    for row in opportunities(data, tf, ctx):
        t = row[1]
        if (
            t < start
            or t + 49 * Timeframe(tf).ms
            > start + ((t - start) // (width * DAY) + 1) * width * DAY
        ):
            continue
        item = resolve(row, tf, side, multiple)
        if item:
            rows.append(item)
    summary = summarize(rows)
    folds = [
        sum(
            start + i * width * DAY <= r[0] < start + (i + 1) * width * DAY
            and np.isfinite(r[4] if r[4] is not None else np.nan)
            and not r[6]
            for r in rows
        )
        for i in range(3)
    ]
    summary["comparableByFold"] = list(map(int, folds))
    if data[0, 0] > start or min(folds) < 30:
        summary["reason"] = "incomplete blocks, descriptive only"
    return summary
