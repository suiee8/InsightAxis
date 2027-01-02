"""Net trend payoff, validation-only risk selection and matched reversal fills."""

from dataclasses import replace

from . import training as lgb
import numpy as np
import pandas as pd

from .execution import Policy
from .metrics import performance
from .model import LEVELS
from .panel import STEP

FREE = Policy(commission_bps=0, spread_bps=0, impact=0)
BASE = Policy()
STRESS = replace(BASE, commission_bps=10, spread_bps=4, impact=0.06)
VARIANTS = ("ema", "volatility", "forecast", "payoff", "combined")
INPUTS = [
    "side",
    "sigma",
    "vol_rank",
    "adx",
    "er",
    "hurst",
    "alignment",
    "innovation",
    "rsi",
    "wave_alignment",
    "confidence",
    "pattern_alignment",
]


def trend_rows(rows):
    """Use only information at the EMA entry decision."""
    d = rows.baseline
    return pd.DataFrame(
        dict(
            side=d,
            sigma=rows.sigma,
            vol_rank=rows.vol_rank,
            adx=rows.adx,
            er=rows.er,
            hurst=rows.hurst,
            alignment=d * (rows["1d_trend"] + rows["1w_trend"]) / 2,
            innovation=d * rows.innovation,
            rsi=d * rows.rsi,
            wave_alignment=d * rows.wave_dir,
            confidence=rows.confidence,
            pattern_alignment=d * rows.pattern_dir,
        )
    )[INPUTS]


def reversal_trades(prices, rows, weights, policy=BASE, *, liquidate=True):
    """Entry at the next open. Simultaneous exit and reversal pay both fills."""
    sides = rows.baseline.to_numpy()
    indices = rows.i.to_numpy()
    if len(rows) < 2 or not (np.diff(indices) == 1).all() or len(rows) != len(weights):
        raise ValueError("need a contiguous decision clock")
    if not np.isfinite(weights).all() or np.any((weights < 0) | (weights > 1)):
        raise ValueError("invalid allocation")
    changes = np.flatnonzero(np.r_[True, sides[1:] != sides[:-1]])
    changes = changes[changes < len(rows) - 1]
    fee = policy.commission_bps / 10000
    friction = policy.spread_bps / 20000 + policy.impact * rows.sigma.to_numpy()
    records = []
    for k, pos in enumerate(changes):
        terminal = k == len(changes) - 1
        if (terminal and not liquidate) or not sides[pos] or not weights[pos]:
            continue
        i, side, w = int(indices[pos]), int(sides[pos]), float(weights[pos])
        end = len(rows) - 1 if terminal else changes[k + 1]
        j = int(indices[end]) if terminal else int(indices[end]) + 1
        entry = prices[i + 1, 0] * (1 + side * friction[pos])
        # A scheduled final close also uses a previously observed impact estimate.
        cost = friction[end - 1 if terminal else end]
        fill = prices[j, 3 if terminal else 0] * (1 - side * cost)
        net = side * (fill / entry - 1) - fee * (1 + fill / entry)
        records.append(
            dict(
                i=i,
                exit=j,
                entry=entry,
                fill=fill,
                side=side,
                ret=float(w * net),
                weight=w,
                terminal=terminal,
                regime=rows.regime.iat[pos],
            )
        )
    return records


def train_payoff(run, count, cutoff):
    """Only finished legs in each instrument's pre-validation prefix can become targets."""
    xs, ys, ends = [], [], []
    for a in range(count):
        frame = run.frames[a]
        history = frame[(frame.close_time + STEP < cutoff) & frame.eligible]
        trades = reversal_trades(run.prices[a], history, np.ones(len(history)), liquidate=False)
        if not trades:
            continue
        sample = frame.iloc[[t["i"] for t in trades]]
        xs.append(trend_rows(sample))
        ys.extend(np.clip([t["ret"] for t in trades] / sample.sigma.to_numpy(), -10, 10))
        ends.append(int(frame.close_time.iat[trades[-1]["exit"]]))
    model = lgb.LGBMRegressor(
        n_estimators=60,
        learning_rate=0.04,
        num_leaves=5,
        min_child_samples=40,
        reg_lambda=8.0,
        reg_alpha=1.0,
        n_jobs=1,
        random_state=17,
        verbosity=-1,
    )
    model.fit(pd.concat(xs, ignore_index=True), ys)
    return model, dict(legs=len(ys), last_label=max(ends))


def corrections(pred, actual):
    """Half shrinkage toward the raw forecast. Calibrate each level and horizon independently."""
    error = actual[:, :, None] - pred
    return 0.5 * np.stack([np.quantile(error[:, :, j], p, axis=0) for j, p in enumerate(LEVELS)], axis=-1)


def allocations(rows, q, model):
    side = rows.baseline.to_numpy()
    good = model.predict(trend_rows(rows)) >= 0
    agrees = side * q[:, -1, 2] >= 0
    vol = np.minimum(1.0, 0.012 / rows.sigma.to_numpy())
    return dict(
        ema=np.ones(len(rows)),
        volatility=vol,
        forecast=np.where(agrees, 1.0, 0.5),
        payoff=np.where(good, 1.0, 0.5),
        combined=vol * (0.5 + 0.25 * good + 0.25 * agrees),
    )


def account(prices, lo, hi, trades, policy=BASE):
    """Compose an exit and new entry on the same bar multiplicatively."""
    gross = np.ones(hi - lo + 1)
    exposure = np.zeros(len(gross))
    for t in trades:
        i, j = t["i"], t["exit"]
        w = t["weight"]
        change = t["side"] * (prices[i + 1 : j, 3] / t["entry"] - 1) - policy.commission_bps / 1e4
        curve = np.r_[1.0, 1 + w * change, 1 + t["ret"]]
        if np.any(curve <= 0):
            raise ValueError("insolvency in account path")
        gross[i + 1 - lo : j + 1 - lo] *= curve[1:] / curve[:-1]
        exposure[i + 1 - lo : j - lo + int(t.get("terminal", False))] = w
    if not np.isclose(gross.prod(), np.prod([1 + t["ret"] for t in trades]), rtol=1e-10):
        raise ValueError("mark reconciliation failure")
    return gross, exposure


def evaluate(prices, lo, hi, trades, policy=BASE):
    gross, exposure = account(prices, lo, hi, trades, policy)
    metrics = performance(gross - 1, trades, 2190)
    metrics.update(
        mean_close_allocation=float(exposure.mean()), turnover=float(sum(2 * t["weight"] for t in trades))
    )
    return metrics


def paired_growth(a, b, block=84, draws=4000):
    """Paired circular block draws on concurrent log returns, conditional on fitted policies."""
    delta = (np.log(np.asarray(a)) - np.log(np.asarray(b))).mean(axis=0)
    n = len(delta)
    if n < block:
        raise ValueError("insufficient days for paired comparison")
    rng = np.random.default_rng(17)
    starts = rng.integers(0, n, (draws, (n + block - 1) // block))
    cumulative = np.r_[0.0, np.cumsum(np.tile(delta, 2))]
    sizes = np.minimum(block, n - np.arange(starts.shape[1]) * block)
    samples = (cumulative[starts + sizes] - cumulative[starts]).sum(axis=1)
    return dict(log_difference=float(delta.sum()), interval95=np.quantile(samples, [0.025, 0.975]).tolist())


def reversal_book(prices, rows, variants, policy=BASE):
    lo, hi = int(rows.i.iat[0]), int(rows.i.iat[-1])
    return {
        k: evaluate(prices, lo, hi, reversal_trades(prices, rows, v, policy), policy)
        for k, v in variants.items()
    }


def choose(books):
    """Prefer unchanged EMA on ties. Demand a one-point average utility improvement."""
    utility = {
        k: float(np.mean([np.log1p(b[k]["total_return"]) - 0.5 * b[k]["max_drawdown"] for b in books]))
        for k in VARIANTS
    }
    best = max(utility, key=utility.get)
    return (best if utility[best] > utility["ema"] + 0.01 else "ema"), utility
