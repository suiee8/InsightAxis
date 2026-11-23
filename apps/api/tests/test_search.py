from __future__ import annotations

import pytest

from insightaxis_api.config import Settings
from insightaxis_api.providers.base import Instrument
from insightaxis_api.search import SymbolSearch, query_intent

from .conftest import make_instrument


def crypto(symbol: str, venue: str = "binance", name: str | None = None, **kw: object) -> Instrument:
    base = symbol.split("/")[0]
    return make_instrument(symbol, venue, name=name or base, **kw)


def y(symbol: str, name: str, asset_class: str) -> Instrument:
    return make_instrument(
        symbol,
        "yahoo",
        name=name,
        asset_class=asset_class,
        market_type="future" if symbol.endswith("=F") else "cash",
        base=symbol,
        quote="USD",
        delayed=True,
        transport="poll",
    )


class StubProvider:
    asset_classes = ("crypto",)
    settle_ms = 0

    def __init__(self, venue: str, results: dict[str, list[Instrument]], fail: bool = False) -> None:
        self.venue = venue
        self.results = results
        self.fail = fail

    async def search(self, query: str, limit: int, *, asset_class: str | None = None) -> list[Instrument]:
        if self.fail:
            raise RuntimeError("down")
        return self.results.get(query.lower(), [])[:limit]


GOLD_CRYPTO = crypto("GOLD/USDC:USDC", "coinbase", name="GOLD perpetual", market_type="perp", quote="USDC")
GOLD_RESULTS = [
    y("GOLD", "Gold.com, Inc.", "equity"),
    y("GC=F", "Gold Dec 26", "commodity"),
    y("MGC=F", "Micro Gold Futures,Dec-2026", "commodity"),
    y("GLD", "SPDR Gold Shares", "etf"),
    y("GS", "Goldman Sachs Group, Inc. (The)", "equity"),
]


def engine(fail_yahoo: bool = False) -> SymbolSearch:
    yahoo = StubProvider(
        "yahoo",
        {
            "gold": GOLD_RESULTS,
            "apple": [y("AAPL", "Apple Inc.", "equity"), y("APLE", "Apple Hospitality REIT, Inc.", "equity")],
        },
        fail=fail_yahoo,
    )
    yahoo.asset_classes = ("equity", "etf", "commodity", "index", "forex")  # type: ignore[assignment]
    cb = StubProvider(
        "coinbase",
        {
            "gold": [GOLD_CRYPTO],
            "GOLD": [GOLD_CRYPTO],
            "bitcoin": [crypto("BTC/USD", "coinbase", name="Bitcoin")],
        },
    )
    bn = StubProvider(
        "binance",
        {
            "btc": [crypto("BTC/USDT", name="Bitcoin"), crypto("BTC/EUR", name="Bitcoin")],
            "BTC": [crypto("BTC/USDT", name="Bitcoin"), crypto("BTC/EUR", name="Bitcoin")],
            "ethusdt": [crypto("ETH/USDT", name="Ether")],
            "wif": [crypto("WIF/USDT", name="WIF")],
            "bitcoin": [crypto("BTC/USDT", name="Bitcoin")],
        },
    )
    return SymbolSearch({"binance": bn, "coinbase": cb, "yahoo": yahoo})  # type: ignore[dict-item]


# ---- intent ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "q",
    [
        "BTC",
        "btc",
        "ETHUSDT",
        "ethusdt",
        "ETH/USDT",
        "eth-usdt",
        "AAPL",
        "aapl",
        "EURUSD=X",
        "^GSPC",
        "WIF",
        "GOLD",
        "sol",
        "link",
        "BRK.B",
        "1000PEPE",
    ],
)
def test_tickers_are_read_as_tickers(q: str) -> None:
    assert query_intent(q, [y("GOLD", "Gold.com, Inc.", "equity")] if q == "GOLD" else []) == "ticker"


@pytest.mark.parametrize("q", ["gold", "Gold", "apple", "silver", "crude oil"])
def test_common_words_are_read_as_names(q: str) -> None:
    assert query_intent(q, GOLD_RESULTS) == "name"


def test_word_list_fallback_when_providers_return_nothing() -> None:
    assert query_intent("gold", []) == "name"
    assert query_intent("wif", []) == "ticker"


# ---- ranking -----------------------------------------------------------------------------------


async def test_common_word_favours_commodity_stock_index_over_crypto() -> None:
    res, failed, intent = await engine().search("gold")
    assert intent == "name" and failed == []
    symbols = [i.symbol for i in res]
    assert symbols[0] == "GC=F"  # commodity first
    assert symbols.index("GOLD/USDC:USDC") == len(symbols) - 1  # crypto of the same name last
    non_crypto = [i for i in res if i.asset_class != "crypto"]
    assert res[: len(non_crypto)] == non_crypto
    assert {"GC=F", "GOLD", "GLD"} <= set(symbols[:5])


async def test_company_name_finds_the_stock_first() -> None:
    res, _, intent = await engine().search("apple")
    assert intent == "name" and res[0].symbol == "AAPL"


@pytest.mark.parametrize(
    ("q", "first"),
    [
        ("BTC", "BTC/USDT"),
        ("btc", "BTC/USDT"),
        ("ETHUSDT", "ETH/USDT"),
        ("ethusdt", "ETH/USDT"),
        ("WIF", "WIF/USDT"),
    ],
)
async def test_clear_tickers_keep_exact_matches_first(q: str, first: str) -> None:
    res, _, intent = await engine().search(q)
    assert intent == "ticker" and res[0].symbol == first


async def test_uppercase_gold_is_a_ticker_search() -> None:
    res, _, intent = await engine().search("GOLD")
    assert intent == "ticker" and res[0].symbol == "GOLD/USDC:USDC"


async def test_crypto_real_name_still_wins_for_name_queries() -> None:
    # "bitcoin" is an ordinary word, but it is the real name of BTC: crypto must stay first.
    s = engine()
    s.providers["yahoo"].results["bitcoin"] = [y("GBTC", "Grayscale Bitcoin Trust ETF", "etf")]  # type: ignore[attr-defined]
    res, _, _ = await s.search("bitcoin")
    assert res[0].symbol in ("BTC/USDT", "BTC/USD")


async def test_name_ranking_survives_yahoo_outage() -> None:
    res, failed, intent = await engine(fail_yahoo=True).search("gold")
    assert failed == ["yahoo"] and intent == "name"
    assert [i.symbol for i in res] == ["GOLD/USDC:USDC"]  # nothing else to show, nothing invented


# ---- OKX switch ----------------------------------------------------------------------------------


def test_okx_is_off_by_default_and_switchable(monkeypatch: pytest.MonkeyPatch) -> None:
    assert "okx" not in Settings().venues
    assert Settings(enable_okx=True).venues[-1] == "okx"
    assert Settings(enable_okx=True, venues=["binance", "okx"]).venues.count("okx") == 1
    monkeypatch.setenv("IA_ENABLE_OKX", "true")
    assert "okx" in Settings().venues
