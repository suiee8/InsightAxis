"""Normalized market-data schema shared by every provider."""

from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from .timeframes import Timeframe

_SYMBOL = re.compile(r"^[A-Z0-9]{1,20}/[A-Z0-9]{1,20}(:[A-Z0-9]{1,20})?$")
_VENUE = re.compile(r"^[a-z0-9]{2,20}$")


def _check_symbol(v: str) -> str:
    if not _SYMBOL.fullmatch(v):
        raise ValueError("symbol must look like BASE/QUOTE (uppercase), e.g. BTC/USDT")
    return v


def _check_venue(v: str) -> str:
    if not _VENUE.fullmatch(v):
        raise ValueError("venue must be a lowercase identifier, e.g. binance")
    return v


Symbol = Annotated[str, AfterValidator(_check_symbol)]
Venue = Annotated[str, AfterValidator(_check_venue)]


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
    is_closed: bool


class CandleColumns(BaseModel):
    """Columnar form of ``list[Candle]`` for the fixed (symbol, venue, timeframe) in the envelope."""

    ts: list[int]
    o: list[float]
    h: list[float]
    l: list[float]  # noqa: E741
    c: list[float]
    v: list[float]
    is_closed: list[bool]


class CandlesResponse(BaseModel):
    symbol: str
    venue: str
    timeframe: Timeframe
    source: str = Field(description="Provider that produced the data, e.g. ccxt:binance")
    delayed: bool = Field(description="True when the provider serves delayed (not real-time) data")
    fetched_at: int = Field(description="Server time (epoch ms) when the upstream call completed")
    format: Literal["columns", "rows"]
    count: int
    columns: CandleColumns | None = None
    rows: list[Candle] | None = None
