"""Read-only, descriptive enrichment from stored outcomes and closed candles."""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
from pydantic import BaseModel

from ..feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from ..store import Bars, CandleStore
from ..timeframes import Timeframe
from .stats import MIN_SAMPLES, wilson

Regime = Literal["bull", "bear", "sideways", "unknown"]
DAY = Timeframe.D1.ms
REGIME_DAYS = 60


class MarketSnapshot(BaseModel):
    close: float
    closed_at: int
    change_fraction: float | None
    btc_regime: Regime


class KeyLevelRate(BaseModel):
    eligible: int = 0
    hits: int = 0
    rate: float | None = None
    rate_95: tuple[float, float] | None = None


def btc_regime(bars: Bars, as_of: int) -> Regime:
    index = int(np.searchsorted(bars.ts, as_of - DAY, side="right")) - 1
    if index < REGIME_DAYS or as_of - (int(bars.ts[index]) + DAY) >= DAY:
        return "unknown"
    times = bars.ts[index - REGIME_DAYS : index + 1]
    closes = bars.c[index - REGIME_DAYS : index + 1]
    if (np.diff(times) != DAY).any() or not np.isfinite(closes).all() or (closes <= 0).any():
        return "unknown"
    change = float(closes[-1] / closes[0] - 1)
    if change > 0.15:
        return "bull"
    if change < -0.15:
        return "bear"
    return "sideways"


def btc_history(cache: CandleStore, first: int, last: int, *, pre_holdout: bool) -> Bars:
    start = first - (REGIME_DAYS + 2) * DAY
    end = last - DAY
    if pre_holdout:
        end = min(end, PRE_HOLDOUT_END_MS - DAY - 1)
    else:
        start = max(start, HOLDOUT_END_MS)
    return cache.read("binance", "BTC/USDT", "1d", start, end) if end >= start else Bars.empty()


def market_snapshot(
    cache: CandleStore, venue: str, symbol: str, tf: Timeframe, now: int
) -> MarketSnapshot | None:
    bars = cache.read(venue, symbol, tf.value, HOLDOUT_END_MS, now - tf.ms, 2)
    if not len(bars) or not np.isfinite(bars.c[-1]) or bars.c[-1] <= 0:
        return None
    change = None
    if len(bars) == 2 and bars.ts[-1] - bars.ts[0] == tf.ms and np.isfinite(bars.c[0]) and bars.c[0] > 0:
        change = float(bars.c[-1] / bars.c[0] - 1)
    closed_at = int(bars.ts[-1]) + tf.ms
    return MarketSnapshot(
        close=float(bars.c[-1]),
        closed_at=closed_at,
        change_fraction=change,
        btc_regime="unknown",
    )


def key_level_rate(rows: list[dict[str, Any]], level: str, outcome: str) -> KeyLevelRate:
    eligible = [row for row in rows if row.get(level) is not None]
    hits = sum(row.get("outcome") == outcome for row in eligible)
    n = len(eligible)
    return KeyLevelRate(
        eligible=n,
        hits=hits,
        rate=hits / n if n >= MIN_SAMPLES else None,
        rate_95=wilson(hits, n) if n >= MIN_SAMPLES else None,
    )
