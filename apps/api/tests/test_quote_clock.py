from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from insightaxis_api.providers import ccxt_provider as provider


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "lead,advance,available", [(1500, 1500, True), (1500, 1499, False), (3000, 0, False), (-5, 0, True)]
)
async def test_venue_clock(monkeypatch, lead, advance, available):
    clock = [100000]
    quote = dict(
        symbol="BTCUSDT", time=clock[0] + lead, bidPrice="100", askPrice="101", bidQty="50", askQty="51"
    )
    exchange = SimpleNamespace(
        market=lambda _: {"id": "BTCUSDT", "precision": {"price": 0.1}},
        fapiPublicGetExchangeInfo=AsyncMock(
            return_value={"symbols": [{"symbol": "BTCUSDT", "status": "TRADING"}]}
        ),
        fapiPublicGetTickerBookTicker=AsyncMock(return_value=quote),
    )

    async def sleep(delay):
        assert delay == lead / 1000
        clock[0] += advance

    monkeypatch.setattr(provider, "now_ms", lambda: clock[0])
    monkeypatch.setattr(provider, "asyncio", SimpleNamespace(sleep=sleep))
    market = await provider.CcxtProvider.plan_market(
        SimpleNamespace(venue="binance", _ex=exchange), "BTC/USDT:USDT"
    )
    assert bool(market) is available
    if available:
        assert market["quoteAt"] == quote["time"] <= clock[0]
