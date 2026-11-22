from __future__ import annotations

import pytest

from insightaxis_api.models import Candle
from insightaxis_api.timeframes import Timeframe, bucket_start, is_closed, last_closed_open

DAY = 86_400_000


@pytest.mark.parametrize("tf", list(Timeframe))
def test_every_timeframe_divides_a_day(tf: Timeframe) -> None:
    assert DAY % tf.ms == 0


def test_bucket_alignment() -> None:
    ts = 1_800_000_123_456
    assert bucket_start(ts, Timeframe.M1) == 1_800_000_120_000
    assert bucket_start(ts, Timeframe.D1) % DAY == 0


def test_is_closed_boundary_and_settle() -> None:
    open_ts = 1_800_000_000_000
    assert not is_closed(open_ts, Timeframe.M1, open_ts + 59_999)
    assert is_closed(open_ts, Timeframe.M1, open_ts + 60_000)
    assert not is_closed(open_ts, Timeframe.M1, open_ts + 60_000, settle_ms=2_000)
    assert last_closed_open(Timeframe.M1, open_ts + 61_000) == open_ts
    assert last_closed_open(Timeframe.M1, open_ts + 61_000, settle_ms=2_000) == open_ts - 60_000


def test_candle_schema_rejects_bad_values() -> None:
    base = {
        "venue": "binance",
        "timeframe": Timeframe.M1,
        "ts": 0,
        "o": 1,
        "h": 1,
        "l": 1,
        "c": 1,
        "is_closed": True,
    }
    with pytest.raises(ValueError):
        Candle(symbol="BTC/USDT", v=-1, **base)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        Candle(symbol="btc", v=1, **base)  # type: ignore[arg-type]
