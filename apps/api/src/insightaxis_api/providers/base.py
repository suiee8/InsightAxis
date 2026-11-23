"""Market-data provider interface.

Live prices normally go from the exchange straight to the browser. Providers serve history,
backfill, symbol search, quotes, derivatives context and, through the relay, live bars for
venues the browser cannot reach.
"""

from __future__ import annotations

import time
from dataclasses import asdict, dataclass, field
from typing import Literal, Protocol, runtime_checkable

from ..timeframes import Timeframe

AssetClass = Literal["crypto", "equity", "etf", "fund", "forex", "commodity", "index", "other"]
MarketType = Literal["spot", "perp", "future", "cash"]
#: How live bars reach the browser: straight from the exchange, through the backend relay
#: (exchange stream), or through the backend relay polling a delayed REST source.
Transport = Literal["direct", "relay", "poll"]


class ProviderError(Exception):
    """Base class for provider failures that map to HTTP errors."""


class UnknownSymbol(ProviderError):
    pass


class UnsupportedTimeframe(ProviderError):
    pass


class UpstreamRateLimited(ProviderError):
    pass


class UpstreamUnavailable(ProviderError):
    pass


def now_ms() -> int:
    return time.time_ns() // 1_000_000


@dataclass(frozen=True)
class Instrument:
    venue: str
    symbol: str
    name: str
    asset_class: AssetClass
    market_type: MarketType
    base: str
    quote: str
    #: Listing exchange for securities (e.g. "NMS"); the venue itself for crypto.
    exchange: str
    delayed: bool
    transport: Transport
    timeframes: tuple[str, ...]
    price_precision: int | None = None
    currency: str | None = None
    #: Trading session (exchange time zone), when the market is not 24/7.
    timezone: str | None = None
    session: tuple[str, str] | None = None

    def to_dict(self) -> dict[str, object]:
        d = asdict(self)
        d["timeframes"] = list(self.timeframes)
        d["session"] = list(self.session) if self.session else None
        return d


@dataclass(frozen=True)
class Quote:
    venue: str
    symbol: str
    last: float
    #: Reference for the change figure: 24 h ago for crypto, previous close for securities.
    ref: float | None
    high: float | None
    low: float | None
    volume_quote: float | None
    ts: int
    delayed: bool

    def to_dict(self) -> dict[str, object]:
        d = asdict(self)
        d["change_pct"] = (self.last - self.ref) / self.ref * 100 if self.ref else None
        return d


@dataclass
class ProviderStatus:
    state: str = "idle"  # idle | ok | error
    last_ok_at: int | None = None
    last_error_at: int | None = None
    last_error: str | None = None
    last_latency_ms: float | None = None
    calls: int = 0
    errors: int = 0
    extra: dict[str, object] = field(default_factory=dict)

    def ok(self, latency_ms: float) -> None:
        self.state = "ok"
        self.calls += 1
        self.last_ok_at = now_ms()
        self.last_latency_ms = round(latency_ms, 1)

    def fail(self, err: Exception) -> None:
        self.state = "error"
        self.calls += 1
        self.errors += 1
        self.last_error_at = now_ms()
        # Upstream error text holds URLs and payload snippets, never credentials (all
        # market-data calls are unauthenticated). Truncated to keep logs and /health small.
        self.last_error = f"{type(err).__name__}: {str(err)[:200]}"

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


@dataclass(frozen=True)
class Page:
    """Raw provider rows ``[ts, o, h, l, c, v]`` ascending; may include the forming bar."""

    rows: list[list[float]]


@runtime_checkable
class Provider(Protocol):
    venue: str
    source: str
    status: ProviderStatus
    asset_classes: tuple[AssetClass, ...]
    #: Time after a bucket ends before its bar is treated as final (delayed feeds need more).
    settle_ms: int

    async def instrument(self, symbol: str) -> Instrument: ...

    async def search(self, query: str, limit: int, *, asset_class: str | None = None) -> list[Instrument]: ...

    async def fetch_range(self, symbol: str, tf: Timeframe, start: int, end: int) -> list[list[float]]:
        """Every bar with ``start <= ts <= end`` (bar open times, ms). Paginates internally."""
        ...

    async def fetch_latest(self, symbol: str, tf: Timeframe, n: int) -> list[list[float]]:
        """The latest ``n`` bars including the forming one."""
        ...

    def earliest(self, symbol: str, tf: Timeframe, now: int) -> int | None:
        """Oldest bar time the provider can serve for this timeframe (None: unknown/unbounded)."""
        ...

    def session_factor(self, symbol: str) -> float:
        """Wall-clock time per bar relative to a 24/7 market (1.0 for crypto)."""
        ...

    async def quotes(self, symbols: list[str]) -> dict[str, Quote]: ...

    async def server_time(self) -> int | None: ...

    async def close(self) -> None: ...
