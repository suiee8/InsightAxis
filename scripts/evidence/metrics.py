"""Pre-registered inference for Phase 10, with daily samples and causal trade cohorts."""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations
from statistics import NormalDist

import numpy as np
from insightaxis_api.ledger.stats import wilson

SEED = 104729
BLOCK_DAYS = 7
REPLICATES = 2000
EULER_GAMMA = 0.5772156649015329
NORMAL = NormalDist()


@dataclass(frozen=True)
class Trade:
    instrument: str
    entry_day: int
    net_r: float
    net_pnl: float
    outcome: str


def daily_sharpe(returns: np.ndarray) -> float | None:
    if len(returns) < 2 or not np.isfinite(returns).all():
        return None
    deviation = float(returns.std(ddof=1))
    return float(returns.mean() / deviation) if deviation > 0 else None


def max_drawdown(returns: np.ndarray) -> float:
    equity = np.concatenate(([1.0], np.cumprod(1 + returns)))
    return float(np.max(1 - equity / np.maximum.accumulate(equity)))


def deflated_probability(
    sharpe: float,
    sample_count: int,
    skewness: float,
    pearson_kurtosis: float,
    trial_variance: float,
    trials: int,
) -> float | None:
    """Bailey and López de Prado, DSR equations (4) and (5), in sample-period units."""
    if sample_count < 3 or trials < 1 or trial_variance < 0:
        return None
    expected = 0.0
    if trials > 1:
        expected = math.sqrt(trial_variance) * (
            (1 - EULER_GAMMA) * NORMAL.inv_cdf(1 - 1 / trials)
            + EULER_GAMMA * NORMAL.inv_cdf(1 - 1 / (trials * math.e))
        )
    denominator = 1 - skewness * sharpe + (pearson_kurtosis - 1) * sharpe**2 / 4
    if not math.isfinite(denominator) or denominator <= 0:
        return None
    z = (sharpe - expected) * math.sqrt(sample_count - 1) / math.sqrt(denominator)
    return NORMAL.cdf(z)


def sharpe_variance(series: list[np.ndarray]) -> tuple[float | None, int]:
    valid = [s for r in series if (s := daily_sharpe(r)) is not None]
    return (float(np.var(valid, ddof=1)) if len(valid) >= 2 else None), len(valid)


def dsr(returns: np.ndarray, variance: float | None, trials: int) -> float | None:
    sharpe = daily_sharpe(returns)
    if sharpe is None or variance is None:
        return None
    centered = (returns - returns.mean()) / returns.std(ddof=0)
    return deflated_probability(
        sharpe,
        len(returns),
        float(np.mean(centered**3)),
        float(np.mean(centered**4)),
        variance,
        trials,
    )


def cscv(blocks: list[np.ndarray]) -> dict:
    """CSCV on matching daily returns. Each block matrix is days × configurations."""
    if len(blocks) < 2 or len(blocks) % 2:
        raise ValueError("CSCV requires an even number of at least two blocks")
    shapes = {block.shape[1] for block in blocks if block.ndim == 2 and len(block) > 0}
    if len(shapes) != 1 or any(block.ndim != 2 or not len(block) for block in blocks):
        raise ValueError(
            "CSCV requires nonempty matrices with the same configuration columns"
        )
    contenders = shapes.pop()
    if contenders < 2:
        raise ValueError("CSCV requires at least two configurations")
    partitions = range(len(blocks))
    values: list[float] = []
    undefined = 0
    for selection in combinations(partitions, len(blocks) // 2):
        train = np.concatenate([blocks[i] for i in selection])
        test = np.concatenate([blocks[i] for i in partitions if i not in selection])
        train_scores = [daily_sharpe(col) for col in train.T]
        test_scores = [daily_sharpe(col) for col in test.T]
        if None in train_scores or None in test_scores:
            undefined += 1
            continue
        is_scores, oos = (
            np.asarray(train_scores, dtype=float),
            np.asarray(test_scores, dtype=float),
        )
        winners = np.flatnonzero(is_scores == is_scores.max())
        ranks = []
        for winner in winners:
            # Rank 1 is the worst. Mid-ranks give symmetric treatment to tied OOS scores.
            rank = (
                1
                + np.count_nonzero(oos < oos[winner])
                + (np.count_nonzero(oos == oos[winner]) - 1) / 2
            )
            ranks.append(rank / (contenders + 1))
        values.append(float(np.mean(np.asarray(ranks) <= 0.5)))
    return {
        "pbo": float(np.mean(values)) if values else None,
        "splits": len(values),
        "undefined_splits": undefined,
        "configurations": contenders,
    }


@lru_cache(maxsize=2)
def bootstrap_indices(n: int) -> np.ndarray:
    width = min(n, BLOCK_DAYS)
    rng = np.random.default_rng(SEED)
    starts = rng.integers(0, n, size=(REPLICATES, math.ceil(n / width)), dtype=np.int32)
    offsets = np.arange(width, dtype=np.int32)
    return ((starts[:, :, None] + offsets) % n).reshape(REPLICATES, -1)[:, :n]


def bootstrap_means(sums: np.ndarray, counts: np.ndarray) -> np.ndarray:
    """Use the complete calendar, including days with zero trades and cross-asset cohorts."""
    if len(sums) < 2 or not np.any(counts):
        return np.array([])
    means = []
    # Reuse the same calendar blocks for all cohorts. Process draws in batches to bound allocations.
    indices = bootstrap_indices(len(sums))
    for start in range(0, REPLICATES, 100):
        draw = indices[start : start + 100]
        totals = counts[draw].sum(axis=1)
        active = totals > 0
        means.extend(sums[draw[active]].sum(axis=1) / totals[active])
    return np.asarray(means)


def interval(sample: np.ndarray) -> list[float] | None:
    return (
        [float(q) for q in np.quantile(sample, [0.025, 0.975])]
        if len(sample) >= 2
        else None
    )


def paired_daily_interval(
    returns: np.ndarray, reference: np.ndarray
) -> list[float] | None:
    if returns.shape != reference.shape:
        raise ValueError("paired comparisons require the same return calendar")
    return interval(bootstrap_means(returns - reference, np.ones(len(returns))))


def summarize(
    trades: list[Trade], returns: np.ndarray, start_day: int, end_day: int
) -> dict:
    wins = sum(t.net_r > 0 for t in trades)
    positive = sum(t.net_pnl for t in trades if t.net_pnl > 0)
    negative = -sum(t.net_pnl for t in trades if t.net_pnl < 0)
    n = len(trades)
    sums = np.zeros(end_day - start_day)
    counts = np.zeros_like(sums)
    for trade in trades:
        index = trade.entry_day - start_day
        if not 0 <= index < len(sums):
            raise ValueError("trade outside its reporting calendar")
        sums[index] += trade.net_r
        counts[index] += 1
    trade_days = int(np.count_nonzero(counts))
    samples = bootstrap_means(sums, counts) if trade_days >= 2 else np.array([])
    sharpe = daily_sharpe(returns)
    return {
        "trades": n,
        "trade_days": trade_days,
        "sparse": n < 30,
        "mean_r": float(sums.sum() / n) if n else None,
        "mean_r_95": interval(samples),
        "bootstrap_effective_replicates": len(samples),
        "mde_r_80pct": float((1.96 + 0.842) * samples.std(ddof=1))
        if len(samples) >= 2
        else None,
        "win_rate": wins / n if n else None,
        "win_rate_95": list(wilson(wins, n)) if n else None,
        "profit_factor": positive / negative if negative else None,
        "profit_factor_reason": (
            "no losses" if positive else "no realized gains or losses"
        )
        if not negative
        else None,
        "daily_observations": len(returns),
        "annualized_sharpe": sharpe * math.sqrt(365) if sharpe is not None else None,
        "max_drawdown": max_drawdown(returns) if len(returns) else None,
        "net_return": float(np.prod(1 + returns) - 1) if len(returns) else None,
    }
