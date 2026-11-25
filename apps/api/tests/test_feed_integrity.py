from datetime import UTC, datetime
from types import SimpleNamespace

from insightaxis_api.feed_integrity import verdict_block
from insightaxis_api.history import HistoryResult
from insightaxis_api.provenance import candles_sha256
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

MINUTE = 60_000
DAY = 24 * 60 * MINUTE
T0 = int(datetime(2026, 1, 5, 14, 30, tzinfo=UTC).timestamp() * 1000)


def result(times, now, *, stale=False, latest=True, asset="crypto"):
    instrument = SimpleNamespace(symbol="TEST", asset_class=asset, timezone="America/New_York")
    bars = Bars.from_rows([[t, 100, 105, 99, 101, 20] for t in times])
    return HistoryResult(instrument, Timeframe.M1, bars, None, False, stale, now, latest)


def provider(session=None):
    return SimpleNamespace(
        settle_ms=2000, session_factor=lambda _: 0.3 if session else 1, regular_session=lambda _: session
    )


def test_latest_feed_has_distinct_gap_and_stale_reasons():
    fresh = result([T0, T0 + MINUTE], T0 + 2 * MINUTE + 13_000)
    assert verdict_block(fresh, provider()) is None
    gap = result([T0 - MINUTE, T0 + MINUTE], fresh.fetched_at)
    assert "gap" in verdict_block(gap, provider())
    bad = result([T0], fresh.fetched_at)
    assert "latest expected" in verdict_block(bad, provider())
    empty_update = result([T0], T0, latest=False)
    assert "provider did not return" in verdict_block(empty_update, provider())


def test_regular_session_breaks_are_distinct_from_interior_gaps():
    regular = provider((T0 + DAY, T0 + DAY + 6 * 60 * MINUTE))
    now = T0 + DAY + 3 * MINUTE
    good = result([T0, T0 + DAY, T0 + DAY + MINUTE, T0 + DAY + 2 * MINUTE], now, asset="equity")
    assert verdict_block(good, regular) is None
    gap = result([T0, T0 + DAY, T0 + DAY + 2 * MINUTE], now, asset="equity")
    assert "within a trading session" in verdict_block(gap, regular)


def test_data_hash_changes_for_a_single_candle_revision():
    bars = result([T0, T0 + MINUTE], T0 + 3 * MINUTE).bars
    updated = Bars(bars.ts, bars.o, bars.h, bars.l, bars.c + 1, bars.v, bars.bv)
    assert candles_sha256(bars) == candles_sha256(bars)
    assert candles_sha256(bars) != candles_sha256(updated)


def test_provider_break_between_two_trading_periods_is_not_a_gap():
    reg = provider((T0, T0 + 30 * MINUTE))
    reg.trading_periods = lambda _: ((T0, T0 + MINUTE), (T0 + 20 * MINUTE, T0 + 30 * MINUTE))
    res = result([T0, T0 + 20 * MINUTE, T0 + 21 * MINUTE], T0 + 22 * MINUTE, asset="equity")
    assert verdict_block(res, reg) is None
