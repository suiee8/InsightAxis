"""History-provider interface. Live prices come from the browser; providers serve history and backfill."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable

from ..models import Candle
from ..timeframes import Timeframe


class ProviderError(Exception):
    """Base class for provider failures that map to HTTP errors."""


class UnknownSymbol(ProviderError):
    pass


class UpstreamRateLimited(ProviderError):
    pass


class UpstreamUnavailable(ProviderError):
    pass


def now_ms() -> int:
    return time.time_ns() // 1_000_000


@dataclass
class ProviderStatus:
    state: str = "idle"  # idle | ok | degraded | error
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
        # Exception text from ccxt contains URLs and payload snippets, never credentials
        # (history calls are unauthenticated). Truncate to keep logs and /health small.
        self.last_error = f"{type(err).__name__}: {str(err)[:200]}"


@runtime_checkable
class HistoryProvider(Protocol):
    venue: str
    source: str
    delayed: bool
    status: ProviderStatus

    async def fetch_candles(
        self, symbol: str, timeframe: Timeframe, *, since: int | None, limit: int
    ) -> list[Candle]: ...

    async def close(self) -> None: ...
