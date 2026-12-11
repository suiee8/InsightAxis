from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.middleware import TokenBucketLimiter
from insightaxis_api.store import CandleStore

from .conftest import MIN, T_NOW, FakeProvider


def test_health_reports_providers_store_and_relay(client: TestClient) -> None:
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] in ("ok", "degraded")
    assert "binance" in body["providers"]
    assert body["store"]["candles"] == 0
    assert body["relay"]["clients"] == 0
    assert isinstance(body["server_time"], int)


def test_candles_columns_schema_closed_flags_and_instrument(client: TestClient) -> None:
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 5})
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "columns" and body["source"] == "fake:binance" and body["delayed"] is False
    assert body["instrument"]["transport"] == "direct"
    cols = body["columns"]
    assert set(cols) == {"ts", "o", "h", "l", "c", "v", "bv", "is_closed"}
    assert body["count"] == len(cols["ts"]) == 6  # 5 final bars + the forming bar
    assert cols["ts"] == sorted(cols["ts"])
    assert all(b - a == MIN for a, b in zip(cols["ts"], cols["ts"][1:], strict=False))
    assert cols["is_closed"] == [True] * 5 + [False]
    assert cols["ts"][-1] == T_NOW - T_NOW % MIN
    assert "rows" not in body


def test_candles_rows_format_uses_normalized_schema(client: TestClient) -> None:
    params = {"symbol": "BTC/USDT", "timeframe": "5m", "limit": 3, "format": "rows"}
    rows = client.get("/api/v1/candles", params=params).json()["rows"]
    assert set(rows[0]) == {"symbol", "venue", "timeframe", "ts", "o", "h", "l", "c", "v", "is_closed"}
    assert rows[0]["symbol"] == "BTC/USDT" and rows[0]["venue"] == "binance" and rows[0]["timeframe"] == "5m"


def test_final_bars_are_persisted_and_reused(
    client: TestClient, fake: FakeProvider, store: CandleStore
) -> None:
    params = {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 50}
    first = client.get("/api/v1/candles", params=params).json()
    assert store.count() >= 50
    calls = len(fake.range_calls)
    second = client.get("/api/v1/candles", params=params).json()
    assert len(fake.range_calls) == calls, "covered ranges must not be fetched again"
    assert first["columns"]["ts"] == second["columns"]["ts"]


def test_paging_back_with_end(client: TestClient) -> None:
    latest = client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 100}
    ).json()
    oldest = latest["columns"]["ts"][0]
    page = client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 100, "end": oldest - MIN}
    ).json()
    ts = page["columns"]["ts"]
    assert len(ts) == 100 and ts[-1] == oldest - MIN and all(page["columns"]["is_closed"])
    assert page["has_more"] is True


def test_since_backfill_returns_everything_after(client: TestClient) -> None:
    since = T_NOW - T_NOW % MIN - 10 * MIN
    body = client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "since": since}
    ).json()
    ts = body["columns"]["ts"]
    assert ts[0] == since and ts[-1] == T_NOW - T_NOW % MIN and len(ts) == 11


@pytest.mark.parametrize("bars_back", [0, 1, 10])
def test_since_between_candle_opens_excludes_earlier_bars(client: TestClient, bars_back: int) -> None:
    current_open = T_NOW - T_NOW % MIN
    since = current_open - bars_back * MIN + 1
    response = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "since": since})
    assert response.status_code == 200
    expected = list(range(current_open - (bars_back - 1) * MIN, current_open + 1, MIN))
    assert response.json()["columns"]["ts"] == expected


def test_end_and_since_together_rejected(client: TestClient) -> None:
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "end": 1, "since": 1})
    assert r.status_code == 422


def test_limit_is_capped_by_settings(settings: Settings, fake: FakeProvider, store: CandleStore) -> None:
    settings.max_candles_per_request = 50
    with TestClient(create_app(settings, providers={"binance": fake}, store=store)) as c:
        r = c.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 4000})
    assert r.status_code == 200
    assert sum(r.json()["columns"]["is_closed"]) == 50


@pytest.mark.parametrize(
    "params",
    [
        {"symbol": "btc/usdt", "timeframe": "1m"},
        {"symbol": "BTC/USDT;DROP", "timeframe": "1m"},
        {"symbol": "BTC USDT", "timeframe": "1m"},
        {"symbol": "BTC/USDT", "timeframe": "7m"},
        {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 0},
        {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 999999},
        {"symbol": "BTC/USDT", "timeframe": "1m", "venue": "Binance!"},
        {"symbol": "BTC/USDT", "timeframe": "1m", "format": "csv"},
    ],
)
def test_input_validation_rejects_bad_params(client: TestClient, params: dict[str, object]) -> None:
    assert client.get("/api/v1/candles", params=params).status_code == 422


@pytest.mark.parametrize(
    "sym", ["AAPL", "BRK-B", "^GSPC", "EURUSD=X", "GC=F", "RELIANCE.NS", "BTC/USDT:USDT"]
)
def test_symbol_pattern_accepts_real_tickers(sym: str) -> None:
    from insightaxis_api.models import check_symbol

    assert check_symbol(sym) == sym


def test_unknown_symbol_and_venue_are_404(client: TestClient) -> None:
    assert client.get("/api/v1/candles", params={"symbol": "ETH/USDT", "timeframe": "1m"}).status_code == 404
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "venue": "kraken"})
    assert r.status_code == 404


@pytest.mark.parametrize("mode", ["ratelimited", "down"])
def test_upstream_failure_with_empty_store_is_503(client: TestClient, fake: FakeProvider, mode: str) -> None:
    fake.mode = mode
    r = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m"})
    assert r.status_code == 503
    assert "columns" not in r.json()


def test_upstream_failure_serves_store_marked_stale(client: TestClient, fake: FakeProvider) -> None:
    params = {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 20}
    assert client.get("/api/v1/candles", params=params).json()["stale"] is False
    fake.mode = "down"
    body = client.get("/api/v1/candles", params=params).json()
    assert body["stale"] is True
    assert len(body["columns"]["ts"]) == 20 and all(body["columns"]["is_closed"])  # no forming bar invented


def test_instrument_endpoint(client: TestClient) -> None:
    r = client.get("/api/v1/instrument", params={"venue": "binance", "symbol": "BTC/USDT"})
    assert r.status_code == 200 and r.json()["timeframes"][0] == "1m"


def test_search_endpoint_and_failed_venues(settings: Settings, store: CandleStore) -> None:
    ok = FakeProvider("binance", symbols=("BTC/USDT", "ETH/USDT"))
    bad = FakeProvider("bybit")
    bad.mode = "down"
    with TestClient(create_app(settings, providers={"binance": ok, "bybit": bad}, store=store)) as c:
        body = c.get("/api/v1/symbols/search", params={"q": "btc"}).json()
    assert [r["symbol"] for r in body["results"]] == ["BTC/USDT"]
    assert body["unavailable_venues"] == []


def test_search_rejects_bad_query(client: TestClient) -> None:
    assert client.get("/api/v1/symbols/search", params={"q": "<script>"}).status_code == 422
    assert client.get("/api/v1/symbols/search", params={"q": "x" * 41}).status_code == 422


def test_quotes_endpoint(client: TestClient) -> None:
    body = client.get("/api/v1/quotes", params={"ids": "binance:BTC/USDT"}).json()
    q = body["quotes"]["binance:BTC/USDT"]
    assert q["last"] == 101.0 and q["change_pct"] == pytest.approx(1.0)
    assert not body["errors"]
    assert client.get("/api/v1/quotes", params={"ids": "binance:BTC/USDT,nope:AAPL"}).status_code == 404
    assert client.get("/api/v1/quotes", params={"ids": "binance"}).status_code == 422
    assert client.get("/api/v1/quotes", params={"ids": "binance:bad sym"}).status_code == 422


def test_quotes_fall_back_to_a_labelled_stored_close(client: TestClient, fake: FakeProvider) -> None:
    params = {"symbol": "BTC/USDT", "timeframe": "4h", "limit": 5}
    candles = client.get("/api/v1/candles", params=params).json()["columns"]
    final = max(i for i, closed in enumerate(candles["is_closed"]) if closed)
    fake.mode = "down"
    body = client.get("/api/v1/quotes", params={"ids": "binance:BTC/USDT"}).json()

    assert body["quotes"] == {}
    assert body["last_closes"]["binance:BTC/USDT"] == {
        "price": candles["c"][final], "ts": candles["ts"][final] + 240 * MIN, "timeframe": "4h",
    }


def test_time_endpoint(client: TestClient) -> None:
    body = client.get("/api/v1/time").json()
    assert body["server_time"] == T_NOW and "venues" in body


def test_cors_allows_only_configured_origins(client: TestClient) -> None:
    ok = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    bad = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers


def test_settings_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError):
        Settings(cors_origins=["*"])
    with pytest.raises(ValueError):
        Settings(venues=["kraken"])
    monkeypatch.setenv("IA_CORS_ORIGINS", "http://a.test, http://b.test")
    monkeypatch.setenv("IA_VENUES", "binance,yahoo")
    s = Settings()
    assert s.cors_origins == ["http://a.test", "http://b.test"] and s.venues == ["binance", "yahoo"]


def test_security_headers_present(client: TestClient) -> None:
    r = client.get("/health")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"


def test_rate_limit_returns_429_with_cors(fake: FakeProvider, store: CandleStore, tmp_path: object) -> None:
    s = Settings(
        rate_limit_per_min=1, rate_limit_burst=2, cors_origins=["http://localhost:3000"], data_dir=tmp_path
    )
    with TestClient(create_app(s, providers={"binance": fake}, store=store)) as c:
        params = {"symbol": "BTC/USDT", "timeframe": "1m", "limit": 2}
        h = {"Origin": "http://localhost:3000"}
        codes = [c.get("/api/v1/candles", params=params, headers=h).status_code for _ in range(4)]
        last = c.get("/api/v1/candles", params=params, headers=h)
        assert c.get("/health").status_code == 200  # ops endpoint is not limited
    assert codes == [200, 200, 429, 429]
    assert last.headers.get("retry-after")
    assert last.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_token_bucket_refills_and_is_bounded() -> None:
    lim = TokenBucketLimiter(per_minute=60, burst=1)
    assert lim.take("a", now=0.0) == 0
    assert lim.take("a", now=0.1) > 0
    assert lim.take("a", now=1.2) == 0
    small = TokenBucketLimiter(per_minute=60, burst=1, max_keys=100)
    for i in range(1000):
        small.take(f"k{i}", now=0.0)
    assert len(small._buckets) == 100


def test_exchange_heatmap_keeps_available_quotes_when_a_venue_is_down(
    settings: Settings, store: CandleStore
) -> None:
    binance = FakeProvider("binance", symbols=("XAU/USDT:USDT",))
    gate = FakeProvider("gate", symbols=("AAPLX/USDT",))
    gate.mode = "down"
    app = create_app(settings, providers={"binance": binance, "gate": gate}, store=store)
    with TestClient(app) as client:
        response = client.get("/api/v1/heatmap?universe=global")
    assert response.status_code == 200
    body = response.json()
    assert not body["delayed"]
    assert [(tile["symbol"], tile["asset_class"]) for tile in body["tiles"]] == [
        ("XAU/USDT:USDT", "commodity")
    ]
    assert "Silver · USDT perpetual" in body["missing"]
