"""Portfolio metrics for saved generic backtests."""

from __future__ import annotations

import hashlib
import math
from collections.abc import Sequence
from typing import Any

import numpy as np

from ..ledger.stats import MIN_SAMPLES
from ..ledger.temporal_risk import interval, return_drawdown

BOOTSTRAP_REPLICATES = 1_000
BOOTSTRAP_BATCH_SIZE = 50
BOOTSTRAP_METHOD = "deterministic circular-block bootstrap (1000 replicates)"


def _estimate(
    unit: str,
    value: float | None = None,
    *,
    interval_95: list[float] | None = None,
    method: str | None = None,
    status: str = "unavailable",
    reason: str | None = None,
) -> dict[str, Any]:
    return {
        "status": "ok" if value is not None else status,
        "value": value,
        "interval_95": interval_95,
        "unit": unit,
        "method": method,
        "reason": reason,
    }


def _bootstrap(returns: np.ndarray, annualization: float) -> tuple[list[float] | None, ...]:
    count = len(returns)
    width = max(1, math.isqrt(count))
    blocks = math.ceil(count / width)
    seed = int.from_bytes(hashlib.sha256(returns.astype("<f8").tobytes()).digest()[:8], "big")
    rng = np.random.default_rng(seed)
    drawdowns, volatilities, sharpes = [], [], []
    for first in range(0, BOOTSTRAP_REPLICATES, BOOTSTRAP_BATCH_SIZE):
        batch_size = min(BOOTSTRAP_BATCH_SIZE, BOOTSTRAP_REPLICATES - first)
        starts = rng.integers(0, count, size=(batch_size, blocks, 1))
        indices = ((starts + np.arange(width)) % count).reshape(batch_size, -1)[:, :count]
        batch = returns[indices]
        deviations = batch.std(axis=1, ddof=1)
        with np.errstate(over="ignore", invalid="ignore"):
            drawdowns.append(return_drawdown(batch, percentage=True))
        volatilities.append(deviations * annualization)
        sharpes.append(
            np.divide(batch.mean(axis=1) * annualization, deviations, out=np.full(batch_size, np.nan), where=deviations > 0)
        )
    draws = (np.concatenate(drawdowns), np.concatenate(volatilities), np.concatenate(sharpes))
    return tuple(interval(values) if np.isfinite(values).sum() >= BOOTSTRAP_REPLICATES // 2 else None for values in draws)


def summarize_portfolio_performance(
    equity: Sequence[float] | np.ndarray,
    *,
    bars_per_year: float,
    trade_count: int,
    exposure: float,
    exposure_method: str,
) -> dict[str, Any]:
    """Describe one marked-to-market path without treating its bars as trade R."""
    path = np.asarray(equity, dtype=np.float64)
    ready = len(path) > MIN_SAMPLES and np.isfinite(path).all() and np.all(path > 0)
    if ready:
        returns = np.diff(path) / path[:-1]
        annualization = math.sqrt(bars_per_year)
        drawdown_ci, vol_ci, sharpe_ci = _bootstrap(returns, annualization)
        deviation = float(returns.std(ddof=1))
        drawdown = _estimate(
            "fraction",
            float(np.max(1 - path / np.maximum.accumulate(path))),
            interval_95=drawdown_ci,
            method=BOOTSTRAP_METHOD,
        )
        volatility = _estimate(
            "annualized fraction", deviation * annualization, interval_95=vol_ci, method=BOOTSTRAP_METHOD
        )
        sharpe = (
            _estimate("annualized", float(returns.mean()) * annualization / deviation, interval_95=sharpe_ci,
                      method=BOOTSTRAP_METHOD)
            if deviation > 0
            else _estimate("annualized", reason="Sharpe is undefined for zero-variance returns.")
        )
    else:
        status = "blocked" if not np.isfinite(path).all() or np.any(path <= 0) else "insufficient"
        reason = "Equity must be positive and finite." if status == "blocked" else f"At least {MIN_SAMPLES} bar returns are required."
        drawdown = _estimate("fraction", status=status, reason=reason)
        volatility = _estimate("annualized fraction", status=status, reason=reason)
        sharpe = _estimate("annualized", status=status, reason=reason)
    return {
        "trade_count": trade_count,
        "mean_r": _estimate("R per trade", reason="Generic backtests record portfolio returns instead of trade R."),
        "max_drawdown": drawdown,
        "volatility": volatility,
        "sharpe": sharpe,
        "average_market_exposure": _estimate("fraction of bars", exposure, method=exposure_method),
        "regime_coverage": {"status": "unavailable", "reason": "Generic backtests do not record verified regime labels."},
    }
