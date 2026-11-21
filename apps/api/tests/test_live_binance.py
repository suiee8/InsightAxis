"""Opt-in network test against the real Binance REST API: IA_LIVE_TESTS=1 pytest -k live"""

from __future__ import annotations

import os
import time

import pytest

from insightaxis_api.providers import CcxtHistoryProvider
from insightaxis_api.timeframes import Timeframe

pytestmark = pytest.mark.skipif(
    os.environ.get("IA_LIVE_TESTS") != "1", reason="set IA_LIVE_TESTS=1 to hit Binance"
)


async def test_live_binance_btc_usdt_1m() -> None:
    p = CcxtHistoryProvider("binance", timeout_ms=15_000)
    try:
        rows = await p.fetch_candles("BTC/USDT", Timeframe.M1, since=None, limit=50)
    finally:
        await p.close()
    assert 45 <= len(rows) <= 50
    now = time.time() * 1000
    assert rows[-1].ts <= now < rows[-1].ts + 2 * 60_000, "last bar should be the current minute"
    assert rows[-1].is_closed is False
    assert all(r.is_closed for r in rows[:-1])
    assert all(r.l <= min(r.o, r.c) <= max(r.o, r.c) <= r.h for r in rows)
