"""Risk inference on aligned calendar-day observations."""

from __future__ import annotations

import numpy as np

DAYS_PER_YEAR = 365
BLOCK_DAYS = 7
BOOTSTRAP_SEED = 104729
MIN_DAYS = 30


def interval(values: np.ndarray) -> list[float] | None:
    finite = values[np.isfinite(values)]
    return np.quantile(finite, [0.025, 0.975]).tolist() if finite.size else None


def samples(n: int) -> np.ndarray:
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    starts = rng.integers(0, n, size=(1000, (n + BLOCK_DAYS - 1) // BLOCK_DAYS, 1))
    return ((starts + np.arange(BLOCK_DAYS)) % n).reshape(len(starts), -1)[:, :n]


def return_drawdown(returns: np.ndarray, *, percentage: bool) -> np.ndarray:
    initial = np.zeros((*returns.shape[:-1], 1))
    values = np.concatenate([initial, returns], axis=-1)
    if percentage:
        equity = np.cumprod(1 + values, axis=-1)
        return (1 - equity / np.maximum.accumulate(equity, axis=-1)).max(axis=-1)
    equity = np.cumsum(values, axis=-1)
    return (np.maximum.accumulate(equity, axis=-1) - equity).max(axis=-1)


def ratios(values: np.ndarray) -> np.ndarray:
    stdev = values.std(axis=-1, ddof=1)
    return np.divide(
        values.mean(axis=-1) * np.sqrt(DAYS_PER_YEAR),
        stdev,
        out=np.full_like(stdev, np.nan),
        where=stdev > 0,
    )


def temporal_risk(returns: np.ndarray, *, percentage: bool, n: int) -> dict:
    result: dict = {"calendar_days": len(returns), "n": n}
    if n < 30 or len(returns) < MIN_DAYS:
        return result
    drawn = returns[samples(len(returns))]
    sharpe = float(ratios(returns))
    result.update(
        drawdown=float(return_drawdown(returns, percentage=percentage)),
        drawdown_95=interval(return_drawdown(drawn, percentage=percentage)),
        annualized_vol=float(returns.std(ddof=1) * np.sqrt(DAYS_PER_YEAR)),
        annualized_vol_95=interval(drawn.std(axis=-1, ddof=1) * np.sqrt(DAYS_PER_YEAR)),
        sharpe=sharpe if np.isfinite(sharpe) else None,
        sharpe_95=interval(ratios(drawn)),
    )
    return result


def paired_risk(engine: np.ndarray, benchmark: np.ndarray, *, engine_trades: int) -> dict:
    if len(engine) != len(benchmark) or len(engine) < MIN_DAYS or engine_trades < 30:
        return {}
    idx = samples(len(engine))
    return {
        "delta_sharpe_95": interval(ratios(engine[idx]) - ratios(benchmark[idx])),
        "delta_bps_per_day_95": interval((engine[idx] - benchmark[idx]).mean(axis=-1) * 10_000),
    }
