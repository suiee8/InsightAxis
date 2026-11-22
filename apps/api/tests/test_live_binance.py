"""Opt-in network tests against real providers: IA_LIVE_TESTS=1 pytest -k live"""

from __future__ import annotations

import os
import time

import pytest

from insightaxis_api.history import HistoryService
from insightaxis_api.providers.ccxt_provider import CcxtProvider
from insightaxis_api.providers.yahoo import YahooProvider
from insightaxis_api.store import CandleStore
from insightaxis_api.timeframes import Timeframe

pytestmark = pytest.mark.skipif(
    os.environ.get("IA_LIVE_TESTS") != "1", reason="set IA_LIVE_TESTS=1 for network tests"
)


@pytest.fixture(autouse=True)
def fixed_now() -> None:  # override the frozen clock: these tests use real time
    return None


@pytest.mark.parametrize(
    ("venue", "symbol"), [("binance", "BTC/USDT"), ("bybit", "BTC/USDT"), ("coinbase", "BTC/USD")]
)
async def test_live_ccxt_history_paging(venue: str, symbol: str) -> None:
    p = CcxtProvider(venue, timeout_ms=15_000)
    store = CandleStore(":memory:")
    try:
        h = HistoryService(store, {venue: p})
        res = await h.get(venue, symbol, Timeframe.M1, limit=1500)
        assert len(res.bars) == 1500, f"{venue} returned {len(res.bars)}"
        # Venues omit buckets with no trades yet (Coinbase does early in a minute), so the
        # forming bar may legitimately be absent.
        assert res.forming is None or res.forming[0] <= time.time() * 1000
        diffs = (res.bars.ts[1:] - res.bars.ts[:-1]).tolist()
        assert min(diffs) == 60_000, "duplicates or misaligned bars"
        if venue != "coinbase":  # Coinbase omits empty minutes; the others publish flat bars
            assert set(diffs) == {60_000}, f"gaps: {sorted(set(diffs))[:5]}"
        first = int(res.bars.ts[0])
        older = await h.get(venue, symbol, Timeframe.M1, limit=500, end=first - 60_000)
        assert len(older.bars) == 500 and int(older.bars.ts[-1]) < first
    finally:
        await p.close()
        store.close()


async def test_live_binance_perp_derivatives() -> None:
    p = CcxtProvider("binance", timeout_ms=15_000)
    try:
        d = await p.derivatives("BTC/USDT")
        assert d is not None and d["symbol"] == "BTC/USDT:USDT"
        assert isinstance(d.get("funding_rate"), float) and d.get("open_interest")
    finally:
        await p.close()


async def test_live_yahoo_history_and_search() -> None:
    p = YahooProvider()
    store = CandleStore(":memory:")
    h = HistoryService(store, {"yahoo": p})
    res = await h.get("yahoo", "AAPL", Timeframe.D1, limit=200)
    assert len(res.bars) >= 150 and res.instrument.asset_class == "equity" and res.instrument.delayed
    m5 = await h.get("yahoo", "EURUSD=X", Timeframe.M5, limit=300)
    assert len(m5.bars) >= 200 and m5.instrument.asset_class == "forex"
    found = [i.symbol for i in await p.search("gold", 10)]
    assert "GC=F" in found
    store.close()
