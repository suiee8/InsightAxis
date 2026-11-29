"""Normalized market-data schema shared by every provider."""

from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from .timeframes import Timeframe

# Covers ccxt unified symbols (BTC/USDT, BTC/USDT:USDT, 1000PEPE/USDT) and Yahoo tickers
# (AAPL, BRK-B, ^GSPC, EURUSD=X, GC=F, RELIANCE.NS). Uppercase only; no spaces or quotes.
_SYMBOL = re.compile(r"^\^?[A-Z0-9][A-Z0-9./:=_\-&]{0,39}$")
_VENUE = re.compile(r"^[a-z0-9]{2,20}$")


def check_symbol(v: str) -> str:
    if not _SYMBOL.fullmatch(v):
        raise ValueError("symbol must be an uppercase ticker such as BTC/USDT, AAPL, EURUSD=X or ^GSPC")
    return v


def check_venue(v: str) -> str:
    if not _VENUE.fullmatch(v):
        raise ValueError("venue must be a lowercase identifier, e.g. binance")
    return v


Symbol = Annotated[str, AfterValidator(check_symbol)]
Venue = Annotated[str, AfterValidator(check_venue)]


class Candle(BaseModel):
    """One OHLCV bar. ``ts`` is the bar open time in epoch ms (UTC)."""

    model_config = ConfigDict(frozen=True)

    symbol: Symbol
    venue: Venue
    timeframe: Timeframe
    ts: int = Field(ge=0)
    o: float
    h: float
    l: float  # noqa: E741 - schema field name
    c: float
    v: float = Field(ge=0)
    #: Taker-buy volume in base units where the venue reports it (Binance); null otherwise. Never estimated.
    bv: float | None = None
    is_closed: bool


class CandleColumns(BaseModel):
    """Columnar form of ``list[Candle]`` for the fixed (symbol, venue, timeframe) in the envelope."""

    ts: list[int]
    o: list[float]
    h: list[float]
    l: list[float]  # noqa: E741
    c: list[float]
    v: list[float]
    #: Taker-buy volume per bar (null where the venue does not report it).
    bv: list[float | None] | None = None
    is_closed: list[bool]


class InstrumentOut(BaseModel):
    venue: str
    symbol: str
    name: str
    asset_class: str
    market_type: str
    base: str
    quote: str
    exchange: str
    delayed: bool
    transport: Literal["direct", "relay", "poll"]
    timeframes: list[str]
    price_precision: int | None = None
    currency: str | None = None
    timezone: str | None = None
    session: list[str] | None = None


class CandlesResponse(BaseModel):
    symbol: str
    venue: str
    timeframe: Timeframe
    source: str = Field(description="Provider that produced the data, e.g. ccxt:binance")
    delayed: bool = Field(description="True when the provider serves delayed (not real-time) data")
    fetched_at: int = Field(description="Server time (epoch ms) when the response was assembled")
    has_more: bool = Field(description="Older bars may exist before the first returned bar")
    stale: bool = Field(description="Upstream failed; bars come from the local store only")
    verdict_block: str | None = Field(
        default=None, description="Reason this latest feed cannot generate a verdict"
    )
    instrument: InstrumentOut
    format: Literal["columns", "rows"]
    count: int
    receipt_sha256: str | None = None
    columns: CandleColumns | None = None
    rows: list[Candle] | None = None
