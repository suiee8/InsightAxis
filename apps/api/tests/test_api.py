from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.middleware import TokenBucketLimiter

from .conftest import MIN, FakeProvider


def test_health_reports_providers_and_live_mode(client: TestClient) -> None:
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "binance" in body["history_providers"]
    assert body["live_prices"].startswith("browser-direct")
    assert isinstance(body["server_time"], int)


def test_candles_columns_schema_and_closed_flags(client: TestClient, fake: FakeProvider) -> None:
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 5})
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "columns"
    assert body["source"] == "fake:binance"
    assert body["delayed"] is False
    cols = body["columns"]
    assert set(cols) == {"ts", "o", "h", "l", "c", "v", "is_closed"}
    assert body["count"] == len(cols["ts"]) == 5
    assert cols["ts"] == sorted(cols["ts"])
    assert all(b - a == MIN for a, b in zip(cols["ts"], cols["ts"][1:], strict=False))
    # Only the bucket containing "now" is still forming.
    assert cols["is_closed"] == [True, True, True, True, False]
    assert "rows" not in body


def test_candles_rows_format_uses_normalized_schema(client: TestClient) -> None:
    r = client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "5m", "limit": 3, "format": "rows"}
    )
    assert r.status_code == 200
    rows = r.json()["rows"]
    assert set(rows[0]) == {"symbol", "venue", "timeframe", "ts", "o", "h", "l", "c", "v", "is_closed"}
    assert rows[0]["symbol"] == "BTC/USDT" and rows[0]["venue"] == "binance" and rows[0]["timeframe"] == "5m"


def test_limit_is_capped_by_settings(settings: Settings, fake: FakeProvider) -> None:
    settings.max_candles_per_request = 50
    with TestClient(create_app(settings, providers={"binance": fake})) as c:
        r = c.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 4000})
    assert r.status_code == 200
    assert fake.calls[-1][3] == 50


@pytest.mark.parametrize(
    "params",
    [
        {"symbol": "btc/usdt", "timeframe": "1m"},  # lowercase
        {"symbol": "BTCUSDT", "timeframe": "1m"},  # no slash
        {"symbol": "BTC/USDT;DROP", "timeframe": "1m"},
        {"symbol": "BTC/USDT", "timeframe": "7m"},
        {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 0},
        {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 999999},
        {"symbol": "BTC/USDT", "timeframe": "1m", "venue": "Binance!"},
        {"symbol": "BTC/USDT", "timeframe": "1m", "format": "csv"},
    ],
)
def test_input_validation_rejects_bad_params(client: TestClient, params: dict[str, object]) -> None:
    assert client.get("/api/v1/candles", params=params).status_code == 422


def test_unknown_symbol_and_venue_are_404(client: TestClient) -> None:
    assert client.get("/api/v1/candles", params={"symbol": "ETH/USDT", "timeframe": "1m"}).status_code == 404
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "venue": "kraken"})
    assert r.status_code == 404


@pytest.mark.parametrize("mode", ["ratelimited", "down"])
def test_upstream_failures_are_503_not_fake_data(client: TestClient, fake: FakeProvider, mode: str) -> None:
    fake.mode = mode
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m"})
    assert r.status_code == 503
    assert "columns" not in r.json()


def test_cors_allows_only_configured_origins(client: TestClient) -> None:
    ok = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    bad = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers


def test_wildcard_cors_is_rejected() -> None:
    with pytest.raises(ValueError):
        Settings(cors_origins=["*"])


def test_csv_env_lists(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("IA_CORS_ORIGINS", "http://a.test, http://b.test")
    monkeypatch.setenv("IA_VENUES", "binance,bybit")
    s = Settings()
    assert s.cors_origins == ["http://a.test", "http://b.test"]
    assert s.venues == ["binance", "bybit"]


def test_security_headers_present(client: TestClient) -> None:
    r = client.get("/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"


def test_rate_limit_returns_429_with_cors(fake: FakeProvider) -> None:
    s = Settings(rate_limit_per_min=1, rate_limit_burst=2, cors_origins=["http://localhost:3000"])
    with TestClient(create_app(s, providers={"binance": fake})) as c:
        params = {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 2}
        h = {"Origin": "http://localhost:3000"}
        codes = [c.get("/api/v1/candles", params=params, headers=h).status_code for _ in range(4)]
        last = c.get("/api/v1/candles", params=params, headers=h)
        assert c.get("/health").status_code == 200  # ops endpoint is not limited
    assert codes[:2] == [200, 200]
    assert codes[2:] == [429, 429]
    assert last.headers.get("retry-after")
    assert last.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_token_bucket_refills() -> None:
    lim = TokenBucketLimiter(per_minute=60, burst=1)
    assert lim.take("a", now=0.0) == 0
    assert lim.take("a", now=0.1) > 0
    assert lim.take("a", now=1.2) == 0
    assert lim.take("b", now=0.1) == 0  # independent keys


def test_token_bucket_is_bounded() -> None:
    lim = TokenBucketLimiter(per_minute=60, burst=1, max_keys=100)
    for i in range(1000):
        lim.take(f"k{i}", now=0.0)
    assert len(lim._buckets) == 100
