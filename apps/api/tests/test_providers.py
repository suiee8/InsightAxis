from __future__ import annotations

from typing import Any, ClassVar

import pandas as pd
import pytest

from insightaxis_api.clock import ClockMonitor, estimate
from insightaxis_api.providers.ccxt_provider import CcxtProvider, tick_to_decimals
from insightaxis_api.providers.yahoo import YahooProvider, frame_to_rows
from insightaxis_api.search import SymbolSearch
from insightaxis_api.timeframes import Timeframe

from .conftest import FakeProvider, make_instrument


def test_tick_to_decimals() -> None:
    assert tick_to_decimals(0.01) == 2
    assert tick_to_decimals(0.00001) == 5
    assert tick_to_decimals(1) == 0
    assert tick_to_decimals(None) is None


class FakeExchange:
    timeframes: ClassVar[dict[str, str]] = {"1m": "1m", "5m": "5m", "1h": "1h", "1d": "1d"}
    features: ClassVar[dict[str, Any]] = {"spot": {"fetchOHLCV": {"limit": 3}}}
    has: ClassVar[dict[str, bool]] = {"fetchTickers": True, "fetchTime": True}
    options: ClassVar[dict[str, Any]] = {}

    def __init__(self) -> None:
        self.calls: list[tuple[int | None, int]] = []

    async def load_markets(self, reload: bool = False) -> dict[str, Any]:
        def m(sym: str, base: str, quote: str, **kw: Any) -> dict[str, Any]:
            return {
                "symbol": sym,
                "base": base,
                "quote": quote,
                "active": True,
                "precision": {"price": 0.01},
                **kw,
            }

        return {
            "BTC/USDT": m("BTC/USDT", "BTC", "USDT", spot=True),
            "BTC/EUR": m("BTC/EUR", "BTC", "EUR", spot=True),
            "BTC/USDT:USDT": m("BTC/USDT:USDT", "BTC", "USDT", swap=True, linear=True),
            "WBTC/USDT": m("WBTC/USDT", "WBTC", "USDT", spot=True),
            "ETH/USDT": m("ETH/USDT", "ETH", "USDT", spot=True),
            "OLD/USDT": m("OLD/USDT", "OLD", "USDT", spot=True, active=False),
            "BTC-OPT": m("BTC-OPT", "BTC", "USDT", option=True),
        }

    async def fetch_ohlcv(
        self, symbol: str, tf: str, since: int | None = None, limit: int = 3
    ) -> list[list[float]]:
        self.calls.append((since, limit))
        step = 60_000
        start = since if since is not None else 10 * step
        return [[start + i * step, 1, 2, 0.5, 1.5, 1] for i in range(limit) if start + i * step <= 20 * step]

    async def close(self) -> None:
        return None


async def test_ccxt_markets_filter_and_search_ranking() -> None:
    p = CcxtProvider("binance", timeout_ms=1000, exchange=FakeExchange())
    inst = await p.instrument("BTC/USDT:USDT")
    assert inst.market_type == "perp" and inst.transport == "relay" and inst.price_precision == 2
    assert (await p.instrument("BTC/USDT")).transport == "direct"
    with pytest.raises(Exception, match="not an active"):
        await p.instrument("OLD/USDT")
    with pytest.raises(Exception, match="not an active"):
        await p.instrument("BTC-OPT")
    res = [i.symbol for i in await p.search("btc", 10)]
    assert res[0] == "BTC/USDT" and "BTC/USDT:USDT" in res and "WBTC/USDT" in res
    assert res.index("BTC/EUR") < res.index("WBTC/USDT")  # base match beats prefix match
    assert [i.symbol for i in await p.search("ethusdt", 3)] == ["ETH/USDT"]


async def test_ccxt_fetch_range_paginates_and_stops() -> None:
    ex = FakeExchange()
    p = CcxtProvider("binance", timeout_ms=1000, exchange=ex)
    rows = await p.fetch_range("BTC/USDT", Timeframe.M1, 0, 9 * 60_000)
    assert [r[0] // 60_000 for r in rows] == list(range(10))
    assert ex.calls[0] == (0, 3) and ex.calls[1][0] == 3 * 60_000
    with pytest.raises(Exception, match="does not offer"):
        await p.fetch_range("BTC/USDT", Timeframe.M3, 0, 1)


def test_yahoo_frame_to_rows_handles_tz_nan_and_off_grid_last_row() -> None:
    idx = pd.DatetimeIndex(
        ["2026-11-20 09:30", "2026-11-20 09:31", "2026-11-20 09:32", "2026-11-20 09:32:41"],
        tz="America/New_York",
    )
    df = pd.DataFrame(
        {
            "Open": [1, 2, float("nan"), 4],
            "High": [1, 2, 3, 4],
            "Low": [1, 2, 3, 4],
            "Close": [1, 2, 3, 4],
            "Volume": [10, float("nan"), 30, 40],
        },
        index=idx,
    )
    rows = frame_to_rows(df, Timeframe.M1)
    t0 = int(pd.Timestamp("2026-11-20 14:30", tz="UTC").timestamp() * 1000)  # 09:30 New York (EST)
    assert [r[0] for r in rows] == [t0, t0 + 60_000]  # NaN row dropped, off-grid live row dropped
    assert rows[1][5] == 0.0


class FakeTicker:
    def __init__(self, sym: str) -> None:
        self.sym = sym
        self.history_metadata = {
            "instrumentType": "CURRENCY" if sym.endswith("=X") else "EQUITY",
            "longName": "EUR/USD" if sym.endswith("=X") else "Apple Inc.",
            "currency": "USD",
            "exchangeName": "CCY" if sym.endswith("=X") else "NMS",
            "exchangeTimezoneName": "America/New_York",
            "currentTradingPeriod": {"regular": {"start": 1795660200, "end": 1795683600}},
        }
        self.fast_info = {"lastPrice": 101.0, "previousClose": 100.0, "dayHigh": 102.0, "dayLow": 99.0}

    def history(self, **kw: Any) -> pd.DataFrame:
        idx = pd.DatetimeIndex(["2026-11-20 09:30", "2026-11-20 09:31"], tz="America/New_York")
        return pd.DataFrame(
            {"Open": [1, 2], "High": [1, 2], "Low": [1, 2], "Close": [1, 2], "Volume": [1, 2]}, index=idx
        )


class FakeYF:
    Ticker = FakeTicker

    class Search:
        def __init__(self, q: str, max_results: int, news_count: int) -> None:
            self.quotes = [
                {"symbol": "AAPL", "quoteType": "EQUITY", "longname": "Apple Inc.", "exchDisp": "NASDAQ"},
                {"symbol": "BTC-USD", "quoteType": "CRYPTOCURRENCY", "shortname": "Bitcoin USD"},
                {"symbol": "EURUSD=X", "quoteType": "CURRENCY", "shortname": "EUR/USD"},
            ]


async def test_yahoo_provider_instrument_search_quotes_session() -> None:
    p = YahooProvider(yf_module=FakeYF)
    inst = await p.instrument("EURUSD=X")
    assert inst.asset_class == "forex" and (inst.base, inst.quote) == ("EUR", "USD")
    assert inst.delayed and inst.transport == "poll" and "4h" not in inst.timeframes
    res = await p.search("a", 10)
    assert [i.symbol for i in res] == ["AAPL", "EURUSD=X"]  # crypto filtered out
    q = (await p.quotes(["AAPL"]))["AAPL"]
    assert q.delayed and q.to_dict()["change_pct"] == pytest.approx(1.0)
    assert p.market_open("EURUSD=X", 1795660200000 + 1) is True
    assert p.market_open("EURUSD=X", 1795683600000 + 1) is False
    with pytest.raises(Exception, match="does not offer"):
        await p.fetch_latest("AAPL", Timeframe.H4, 3)


async def test_search_merges_ranks_and_reports_failures() -> None:
    a = FakeProvider("binance", symbols=("BTC/USDT", "BTC/EUR"))
    b = FakeProvider("bybit", symbols=("BTC/USDT",))
    c = FakeProvider("coinbase")
    c.mode = "down"
    s = SymbolSearch({"binance": a, "bybit": b, "coinbase": c})
    res, failed, _ = await s.search("BTC/USDT")
    assert [(i.venue, i.symbol) for i in res][:2] == [("binance", "BTC/USDT"), ("bybit", "BTC/USDT")]
    assert failed == ["coinbase"]
    res2, _, _ = await s.search("btc", asset_class="equity")
    assert res2 == []


def test_clock_estimate_is_symmetric() -> None:
    off, rtt = estimate(1000.0, 1600.0, 1200.0)
    assert off == 500.0 and rtt == 200.0


async def test_clock_monitor_flags_skew() -> None:
    p = FakeProvider()
    p.server_offset_ms = 5000
    m = ClockMonitor({"binance": p})
    await m.refresh()
    s = m.samples["binance"]
    assert 4900 < s.offset_ms < 5100 and s.to_dict()["skewed"] is True


def test_instrument_to_dict_is_json_ready() -> None:
    d = make_instrument().to_dict()
    assert isinstance(d["timeframes"], list) and d["session"] is None


async def test_xstock_aliases_require_an_active_exact_exchange_listing() -> None:
    class StockExchange(FakeExchange):
        async def load_markets(self, reload: bool = False) -> dict[str, Any]:
            markets = await super().load_markets(reload)
            markets["AAPLX/USDT"] = {"base": "AAPLX", "quote": "USDT", "spot": True, "active": True}
            markets["SPYX/USDT"] = {"base": "SPYX", "quote": "USDT", "spot": True, "active": False}
            return markets

    p = CcxtProvider("gate", timeout_ms=1000, exchange=StockExchange())
    assert "equity" in p.asset_classes and "etf" in p.asset_classes
    apple = (await p.search("AAPL", 10))[0]
    assert (apple.symbol, apple.name, apple.asset_class) == ("AAPLX/USDT", "Apple xStock", "equity")
    assert apple.transport == "relay" and not apple.delayed
    assert not await p.search("^GSPC", 10)
    other = CcxtProvider("binance", timeout_ms=1000, exchange=StockExchange())
    assert (await other.instrument("AAPLX/USDT")).asset_class == "crypto"


async def test_ccxt_applies_asset_class_before_ranking_and_limiting() -> None:
    class MixedExchange(FakeExchange):
        async def load_markets(self, reload: bool = False) -> dict[str, Any]:
            return {
                "APPLE/USDT": {"base": "APPLE", "quote": "USDT", "spot": True, "active": True},
                "AAPLX/USDT": {"base": "AAPLX", "quote": "USDT", "spot": True, "active": True},
            }

    p = CcxtProvider("gate", timeout_ms=1000, exchange=MixedExchange())
    assert [i.symbol for i in await p.search("apple", 1, asset_class="equity")] == ["AAPLX/USDT"]
    assert [i.symbol for i in await p.search("apple", 1, asset_class="crypto")] == ["APPLE/USDT"]
    assert await p.search("apple", 1, asset_class="etf") == []
