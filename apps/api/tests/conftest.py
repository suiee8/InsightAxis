from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.providers.base import (
    Instrument,
    ProviderStatus,
    Quote,
    UnknownSymbol,
    UpstreamRateLimited,
    UpstreamUnavailable,
)
from insightaxis_api.store import CandleStore
from insightaxis_api.timeframes import Timeframe

MIN = 60_000
TOKEN = "test-access-token-0123456789abcdef"  # noqa: S105
AUTH = {"x-ia-token": TOKEN}
T_NOW = 1_800_000_000_000 + 30_000  # 30 s into a minute


def make_instrument(symbol: str = "BTC/USDT", venue: str = "binance", **kw: Any) -> Instrument:
    base, _, quote = symbol.partition("/")
    d: dict[str, Any] = dict(
        venue=venue,
        symbol=symbol,
        name="Bitcoin",
        asset_class="crypto",
        market_type="spot",
        base=base,
        quote=quote or "USD",
        exchange=venue,
        delayed=False,
        transport="direct",
        timeframes=tuple(t.value for t in Timeframe),
        price_precision=2,
    )
    d.update(kw)
    return Instrument(**d)


class FakeProvider:
    """Deterministic provider over a synthetic 24/7 series: bar i has close 100 + i."""

    asset_classes = ("crypto",)
    settle_ms = 2_000

    def __init__(
        self, venue: str = "binance", now: int = T_NOW, symbols: tuple[str, ...] = ("BTC/USDT",)
    ) -> None:
        self.venue = venue
        self.source = f"fake:{venue}"
        self.status = ProviderStatus()
        self.mode = "ok"
        self.now = now
        self.symbols = symbols
        self.range_calls: list[tuple[str, str, int, int]] = []
        self.latest_calls = 0
        self.first_ts = 0  # listing time; bars before it do not exist
        self.server_offset_ms = 0

    def _fail(self) -> None:
        if self.mode == "ratelimited":
            raise UpstreamRateLimited("429")
        if self.mode == "down":
            raise UpstreamUnavailable("timeout")

    async def instrument(self, symbol: str) -> Instrument:
        if symbol not in self.symbols:
            raise UnknownSymbol(symbol)
        return make_instrument(symbol, self.venue)

    async def search(self, query: str, limit: int, *, asset_class: str | None = None) -> list[Instrument]:
        self._fail()
        q = query.upper()
        return [make_instrument(s, self.venue) for s in self.symbols if q in s][:limit]

    def bar(self, t: int) -> list[float]:
        i = t // MIN
        c = 100.0 + (i % 1000)
        return [t, c - 0.5, c + 1, c - 1, c, 10.0]

    async def fetch_range(self, symbol: str, tf: Timeframe, start: int, end: int) -> list[list[float]]:
        self._fail()
        self.range_calls.append((symbol, tf.value, start, end))
        t = max(start - start % tf.ms, self.first_ts)
        out = []
        while t <= end and t <= self.now:
            if t >= start:
                out.append(self.bar(t))
            t += tf.ms
        return out

    async def fetch_latest(self, symbol: str, tf: Timeframe, n: int) -> list[list[float]]:
        self._fail()
        self.latest_calls += 1
        last = self.now - self.now % tf.ms
        return [self.bar(last - k * tf.ms) for k in range(n - 1, -1, -1)]

    def earliest(self, symbol: str, tf: Timeframe, now: int) -> int | None:
        return None

    def session_factor(self, symbol: str) -> float:
        return 1.0

    async def quotes(self, symbols: list[str]) -> dict[str, Quote]:
        self._fail()
        return {
            s: Quote(self.venue, s, 101.0, 100.0, 102.0, 99.0, 1e6, self.now, False)
            for s in symbols
            if s in self.symbols
        }

    async def server_time(self) -> int | None:
        import time

        return int(time.time() * 1000) + self.server_offset_ms

    async def close(self) -> None:
        return None


@pytest.fixture(autouse=True)
def fixed_now(monkeypatch: pytest.MonkeyPatch) -> int:
    """Freeze the service clock so closed/forming classification is deterministic."""
    for mod in ("insightaxis_api.history", "insightaxis_api.routes", "insightaxis_api.providers.base"):
        monkeypatch.setattr(f"{mod}.now_ms", lambda: T_NOW)
    return T_NOW


@pytest.fixture
def settings(tmp_path: Any) -> Settings:
    return Settings(
        rate_limit_per_min=6000,
        rate_limit_burst=500,
        cors_origins=["http://localhost:3000"],
        data_dir=tmp_path,
        relay_linger_seconds=0,
        api_token=SecretStr(TOKEN),
    )


@pytest.fixture
def fake() -> FakeProvider:
    return FakeProvider()


@pytest.fixture
def store() -> Iterator[CandleStore]:
    s = CandleStore(":memory:")
    yield s
    s.close()


@pytest.fixture
def client(settings: Settings, fake: FakeProvider, store: CandleStore) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": fake}, store=store)
    with TestClient(app) as c:
        yield c
