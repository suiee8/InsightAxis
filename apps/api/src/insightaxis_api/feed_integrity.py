"""Explain when a candle feed cannot support a new verdict."""

from __future__ import annotations

from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import numpy as np

from .history import HistoryResult
from .providers import Provider
from .store import Bars
from .timeframes import Timeframe, last_closed_open

CRYPTO_GRACE_MS = 10_000
PRE_HOLDOUT_END_MS = 1_741_564_800_000  # 2025-03-10 UTC, exclusive
HOLDOUT_END_MS = 1_767_225_600_000  # 2026-01-01 UTC, exclusive
CONTINUOUS_EQUITY_SESSIONS = {"America/New_York", "America/Toronto", "Europe/London"}


def valid_ohlcv(bars: Bars) -> bool:
    return bool(
        np.isfinite([bars.o, bars.h, bars.l, bars.c, bars.v]).all()
        and (bars.l > 0).all()
        and (bars.v >= 0).all()
        and (bars.l <= np.minimum(bars.o, bars.c)).all()
        and (bars.h >= np.maximum(bars.o, bars.c)).all()
    )


def verdict_block(res: HistoryResult, provider: Provider) -> str | None:
    tf = res.tf
    if res.stale or res.latest_received is False:
        return f"{tf.value} feed is stale. The provider did not return current candles."
    times = res.bars.ts
    if not len(times):
        return f"{tf.value} feed has no closed candles."
    if (np.diff(times) <= 0).any():
        return f"{tf.value} feed has duplicate or out-of-order candles."
    symbol = res.instrument.symbol
    if provider.session_factor(symbol) == 1:
        gaps = np.flatnonzero(np.diff(times) != tf.ms)
        if len(gaps):
            start = int(times[gaps[-1]]) + tf.ms
            return f"{tf.value} feed has a candle gap at {_utc(start)}."
        if int(times[-1]) < last_closed_open(tf, res.fetched_at, provider.settle_ms + CRYPTO_GRACE_MS):
            return f"{tf.value} feed is stale. The latest expected closed candle has not arrived."
        return None

    # A market session can contain breaks. Check the provider's trading periods,
    # and infer a single session only for venues with a continuous regular day.
    current_for = getattr(provider, "regular_session", None)
    current = current_for(symbol) if current_for else None
    periods_for = getattr(provider, "trading_periods", None)
    periods = list(periods_for(symbol)) if periods_for else []
    tz_name = res.instrument.timezone or "UTC"
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz = UTC

    def day(ts: int):
        return datetime.fromtimestamp(ts / 1000, tz).date()

    scheduled_days = {day(start) for start, _ in periods}
    contiguous = tz_name in CONTINUOUS_EQUITY_SESSIONS and res.instrument.asset_class in {
        "equity",
        "etf",
        "index",
    }
    if current and day(current[0]) not in scheduled_days:
        periods.append(current)
    max_lag = max(provider.settle_ms, getattr(provider, "coverage_lag_ms", 0))
    if tf != Timeframe.D1:
        for i in np.flatnonzero(np.diff(times) > tf.ms):
            left, right = int(times[i]), int(times[i + 1])
            known = any(start <= left < right < end for start, end in periods)
            inferred = contiguous and day(left) == day(right) and day(left) not in scheduled_days
            if known or inferred:
                return f"{tf.value} feed has a gap within a trading session at {_utc(left + tf.ms)}."

    available_at = res.fetched_at - max_lag
    forming = int(res.forming[0]) if res.forming else -1
    last = max(int(times[-1]), forming)
    if tf == Timeframe.D1:
        completed = [start for start, end in periods if end <= available_at]
        if completed and day(last) < day(max(completed)):
            return "1d feed is stale. The provider is missing the latest advertised trading session."
    else:
        expected = [
            start + ((min(end, available_at) - start) // tf.ms - 1) * tf.ms
            for start, end in periods
            if min(end, available_at) >= start + tf.ms
        ]
        if expected and last < max(expected):
            return f"{tf.value} feed is stale. The current trading session is missing recent candles."
    return None


def _utc(ts: int) -> str:
    return datetime.fromtimestamp(ts / 1000, UTC).isoformat(timespec="seconds")
