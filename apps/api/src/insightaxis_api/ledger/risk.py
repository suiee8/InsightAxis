"""Position sizing and bootstrap estimates in units of equity and net trade R."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta
from typing import Any

import numpy as np
from pydantic import BaseModel, ConfigDict, Field

from ..history import HistoryService
from ..providers import ProviderError
from ..timeframes import Timeframe

BOOTSTRAP_SEED = 104729
BOOTSTRAP_PATHS = 2000
RUIN_EQUITY = 0.5
DEFAULT_RISK_PCT = 0.5
MAX_RISK_PCT = 1.0
FEE_BPS = 10.0
SLIPPAGE_BPS = 2.0
DAY_MS = Timeframe.D1.ms
MIN_TRADES = 30


class RiskPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    risk_pct: float = Field(default=DEFAULT_RISK_PCT, gt=0, le=MAX_RISK_PCT)
    target_volatility_pct: float = Field(default=10, gt=0, le=100)
    daily_loss_pct: float = Field(default=2, gt=0, le=100)
    weekly_loss_pct: float = Field(default=4, gt=0, le=100)
    heat_pct: float = Field(default=3, gt=0, le=100)
    correlation_cap: float = Field(default=0.75, ge=0, lt=1)


def multiplier(returns: np.ndarray, risk_fraction: float) -> np.ndarray:
    return np.maximum(0, 1 + risk_fraction * returns)


def bootstrap_risk(
    returns: list[float], *, risk_pct: float = DEFAULT_RISK_PCT, basis: str = "initial stop risk"
) -> dict[str, Any]:
    """Draw paths as long as the sample, using intact after-cost outcomes."""
    sample = np.asarray(returns, dtype=float)
    n = len(sample)
    result = {
        "label": "estimate",
        "trades": n,
        "risk_pct": risk_pct,
        "ruin_equity_fraction": RUIN_EQUITY,
        "basis": basis,
        "seed": BOOTSTRAP_SEED,
    }
    if n < MIN_TRADES or not np.isfinite(sample).all():
        return {**result, "available": False, "needed": MIN_TRADES}
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    drawdowns = []
    ruined = 0
    for start in range(0, BOOTSTRAP_PATHS, 100):
        size = min(100, BOOTSTRAP_PATHS - start)
        factors = multiplier(rng.choice(sample, size=(size, n)), risk_pct / 100)
        equity = np.column_stack((np.ones(size), np.cumprod(factors, axis=1)))
        peaks = np.maximum.accumulate(equity, axis=1)
        drawdowns.extend(np.max(1 - equity / peaks, axis=1))
        ruined += int(np.count_nonzero(np.min(equity, axis=1) <= RUIN_EQUITY))
    return {
        **result,
        "available": True,
        "paths": BOOTSTRAP_PATHS,
        "drawdown_percentiles": dict(
            zip(("50", "95", "99"), np.percentile(drawdowns, (50, 95, 99)).tolist(), strict=True)
        ),
        "risk_of_ruin": ruined / BOOTSTRAP_PATHS,
    }


def period_losses(positions: list[dict[str, Any]], now: int) -> tuple[float, float]:
    day = datetime.fromtimestamp(now / 1000, UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    week = day - timedelta(days=day.weekday())
    day_start, week_start = int(day.timestamp() * 1000), int(week.timestamp() * 1000)
    daily, weekly = 1.0, 1.0
    for row in positions:
        if row["status"] != "resolved" or row["exit_ts"] is None or row["net_r"] is None:
            continue
        closed = int(row["exit_ts"]) + Timeframe(row["timeframe"]).ms
        if closed > now or closed < week_start:
            continue
        factor = max(0, 1 + row["net_r"] * row["gross_risk"])
        weekly *= factor
        if closed >= day_start:
            daily *= factor
    return max(0, 1 - daily), max(0, 1 - weekly)


async def daily_returns(history: HistoryService, venue: str, symbol: str) -> dict[int, float]:
    try:
        result = await history.get(venue, symbol, Timeframe.D1, limit=31)
    except (ProviderError, KeyError):
        return {}
    bars = result.bars
    if result.stale or len(bars) < 31 or not np.isfinite(bars.c).all() or (bars.c <= 0).any():
        return {}
    if venue != "yahoo" and (
        (np.diff(bars.ts) != DAY_MS).any() or result.fetched_at >= int(bars.ts[-1]) + 2 * DAY_MS + 60_000
    ):
        return {}
    return dict(
        zip((int(ts) // DAY_MS for ts in bars.ts[1:]), (bars.c[1:] / bars.c[:-1] - 1).tolist(), strict=True)
    )


async def assess_position(
    history: HistoryService,
    plan: dict[str, Any],
    positions: list[dict[str, Any]],
    policy: RiskPolicy,
    now: int,
    *,
    fee_bps: float = FEE_BPS,
    slippage_bps: float = SLIPPAGE_BPS,
) -> dict[str, Any]:
    open_positions = [p for p in positions if p["status"] == "open" and p["verdict_id"] != plan["verdict_id"]]
    heat = sum(p["stop_risk"] for p in open_positions)
    daily, weekly = period_losses(positions, now)
    checks = {"heat": heat, "daily_loss": daily, "weekly_loss": weekly}
    budgets = {
        "Per-trade risk": policy.risk_pct / 100,
        "Daily loss limit": policy.daily_loss_pct / 100 - daily,
        "Weekly loss limit": policy.weekly_loss_pct / 100 - weekly,
        "Portfolio heat limit": policy.heat_pct / 100 - heat,
    }
    constraint = min(budgets, key=budgets.__getitem__)
    budget = budgets[constraint]
    if budget <= 0:
        return {"available": False, "reason": f"{constraint} reached.", **checks}
    market = (plan["venue"], plan["symbol"])
    if any((p["venue"], p["symbol"]) == market for p in open_positions):
        return {
            "available": False,
            "reason": "An open paper position in this market is already fully correlated.",
            **checks,
        }
    returns = await daily_returns(history, *market)
    annual_vol = (
        float(np.std(list(returns.values()), ddof=1) * math.sqrt(252 if market[0] == "yahoo" else 365))
        if returns
        else 0
    )
    if not math.isfinite(annual_vol) or annual_vol <= 0:
        return {
            "available": False,
            "reason": "Thirty usable daily returns are required for volatility targeting.",
            **checks,
        }
    for other in {(p["venue"], p["symbol"]) for p in open_positions}:
        peer = await daily_returns(history, *other)
        dates = sorted(returns.keys() & peer.keys())
        if len(dates) < 20:
            return {
                "available": False,
                "reason": f"Insufficient overlapping daily returns for {other[1]}.",
                **checks,
            }
        x, y = [returns[d] for d in dates], [peer[d] for d in dates]
        if min(np.std(x), np.std(y)) == 0:
            return {"available": False, "reason": f"Correlation is undefined for {other[1]}.", **checks}
        corr = float(np.corrcoef(x, y)[0, 1])
        if not math.isfinite(corr) or abs(corr) > policy.correlation_cap:
            return {
                "available": False,
                "reason": f"Absolute correlation with {other[1]} exceeds the cap.",
                **checks,
            }
    entry, stop = plan["entry"], plan["stop"]
    gross = abs(entry - stop) / entry
    with_cost = gross + (fee_bps + slippage_bps) / 10_000 * (entry + stop) / entry
    vol_cap = min(1, policy.target_volatility_pct / 100 / annual_vol)
    notional = min(vol_cap, budget / with_cost)
    return {
        "available": True,
        "entry": entry,
        "annual_volatility": annual_vol,
        "notional_fraction": notional,
        "gross_risk": notional * gross,
        "stop_risk": notional * with_cost,
        "constraint": constraint if notional < vol_cap else "Volatility and notional cap",
        **checks,
    }
