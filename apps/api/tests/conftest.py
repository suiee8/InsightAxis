from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.models import Candle
from insightaxis_api.providers import ProviderStatus, UnknownSymbol, UpstreamRateLimited, UpstreamUnavailable
from insightaxis_api.providers.ccxt_history import normalize_ohlcv
from insightaxis_api.timeframes import Timeframe

MIN = 60_000


class FakeProvider:
    """Deterministic in-memory provider. ``mode`` selects an error path."""

    venue = "binance"
    source = "fake:binance"
    delayed = False

    def __init__(self, now: int) -> None:
        self.status = ProviderStatus()
        self.mode = "ok"
        self.now = now
        self.calls: list[tuple[str, Timeframe, int | None, int]] = []

    async def fetch_candles(
        self, symbol: str, timeframe: Timeframe, *, since: int | None, limit: int
    ) -> list[Candle]:
        self.calls.append((symbol, timeframe, since, limit))
        if self.mode == "unknown" or symbol != "BTC/USDT":
            raise UnknownSymbol(symbol)
        if self.mode == "ratelimited":
            raise UpstreamRateLimited("429")
        if self.mode == "down":
            raise UpstreamUnavailable("timeout")
        last_open = self.now - (self.now % timeframe.ms)
        raw: list[list[float | int | None]] = [
            [last_open - (limit - 1 - i) * timeframe.ms, 100 + i, 101 + i, 99 + i, 100.5 + i, 10 + i]
            for i in range(limit)
        ]
        self.status.ok(1.0)
        return normalize_ohlcv(raw, symbol=symbol, venue=self.venue, timeframe=timeframe, now=self.now)

    async def close(self) -> None:
        return None


@pytest.fixture
def settings() -> Settings:
    return Settings(rate_limit_per_min=600, rate_limit_burst=50, cors_origins=["http://localhost:3000"])


@pytest.fixture
def fake() -> FakeProvider:
    return FakeProvider(now=1_800_000_000_000 + 30_000)  # 30 s into a minute


@pytest.fixture
def client(settings: Settings, fake: FakeProvider) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": fake})
    with TestClient(app) as c:
        yield c
