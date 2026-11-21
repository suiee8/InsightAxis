from __future__ import annotations

import pytest

from insightaxis_api.models import Candle
from insightaxis_api.providers.ccxt_history import normalize_ohlcv
from insightaxis_api.timeframes import Timeframe, bucket_start, is_closed

DAY = 86_400_000


@pytest.mark.parametrize("tf", list(Timeframe))
def test_every_timeframe_divides_a_day(tf: Timeframe) -> None:
    assert DAY % tf.ms == 0


def test_bucket_alignment() -> None:
    ts = 1_800_000_123_456
    assert bucket_start(ts, Timeframe.M1) == 1_800_000_120_000
    assert bucket_start(ts, Timeframe.D1) % DAY == 0
    assert bucket_start(bucket_start(ts, Timeframe.H4), Timeframe.H4) == bucket_start(ts, Timeframe.H4)


def test_is_closed_boundary() -> None:
    open_ts = 1_800_000_000_000
    assert not is_closed(open_ts, Timeframe.M1, open_ts + 59_999)
    assert is_closed(open_ts, Timeframe.M1, open_ts + 60_000)


def test_normalize_sorts_dedupes_and_drops_incomplete_rows() -> None:
    raw: list[list[float | int | None]] = [
        [120_000, 2, 3, 1, 2.5, 7],
        [60_000, 1, 2, 0.5, 1.5, 5],
        [120_000, 2, 3.5, 1, 2.6, 8],  # duplicate ts: last one wins (newer snapshot)
        [180_000, None, 3, 1, 2, 1],  # incomplete: dropped
    ]
    out = normalize_ohlcv(raw, symbol="BTC/USDT", venue="binance", timeframe=Timeframe.M1, now=150_000)
    assert [c.ts for c in out] == [60_000, 120_000]
    assert out[1].h == 3.5
    assert [c.is_closed for c in out] == [True, False]


def test_candle_schema_rejects_bad_values() -> None:
    with pytest.raises(ValueError):
        Candle(
            symbol="BTC/USDT",
            venue="binance",
            timeframe=Timeframe.M1,
            ts=0,
            o=1,
            h=1,
            l=1,
            c=1,
            v=-1,
            is_closed=True,
        )
    with pytest.raises(ValueError):
        Candle(
            symbol="btc",
            venue="binance",
            timeframe=Timeframe.M1,
            ts=0,
            o=1,
            h=1,
            l=1,
            c=1,
            v=1,
            is_closed=True,
        )
