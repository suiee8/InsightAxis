"""Timeframe parsing and bucket math. All timestamps are epoch milliseconds, UTC."""

from __future__ import annotations

from enum import StrEnum

MINUTE = 60_000


class Timeframe(StrEnum):
    M1 = "1m"
    M3 = "3m"
    M5 = "5m"
    M15 = "15m"
    M30 = "30m"
    H1 = "1h"
    H2 = "2h"
    H4 = "4h"
    H6 = "6h"
    H12 = "12h"
    D1 = "1d"

    @property
    def ms(self) -> int:
        return _MS[self]


_MS: dict[Timeframe, int] = {
    Timeframe.M1: MINUTE,
    Timeframe.M3: 3 * MINUTE,
    Timeframe.M5: 5 * MINUTE,
    Timeframe.M15: 15 * MINUTE,
    Timeframe.M30: 30 * MINUTE,
    Timeframe.H1: 60 * MINUTE,
    Timeframe.H2: 120 * MINUTE,
    Timeframe.H4: 240 * MINUTE,
    Timeframe.H6: 360 * MINUTE,
    Timeframe.H12: 720 * MINUTE,
    Timeframe.D1: 1440 * MINUTE,
}


def bucket_start(ts_ms: int, tf: Timeframe) -> int:
    """Open time of the bucket containing ``ts_ms``. Every supported timeframe divides a UTC day."""
    return ts_ms - (ts_ms % tf.ms)


def is_closed(open_ts_ms: int, tf: Timeframe, now_ms: int, settle_ms: int = 0) -> bool:
    """A bar is final once its interval is over and the provider's settle time has passed."""
    return open_ts_ms + tf.ms + settle_ms <= now_ms


def last_closed_open(tf: Timeframe, now_ms: int, settle_ms: int = 0) -> int:
    """Open time of the newest bar that ``is_closed`` at ``now_ms``."""
    return bucket_start(now_ms - settle_ms, tf) - tf.ms
