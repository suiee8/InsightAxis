"""Exercise the actual external ASGI boundary with synthetic fixtures."""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from yarl import URL

from insightaxis_api.boundary import PUBLIC, claim
from insightaxis_api.main import create_app
from insightaxis_api.outbound import ai_destination, checked_proxy, exchange_target, no_redirect

from .conftest import TOKEN
from .signed_client import sign


def test_public_inventory_and_raw_credential(settings, fake, store):
    assert PUBLIC == {("GET", "/health")}
    with TestClient(create_app(settings, providers={"binance": fake}, store=store)) as raw:
        assert raw.get("/health").json() == {"status": "ok", "mode": "local"}
        for path in ["/api/v1/time", "/internal/session", "/openapi.json", "/docs", "/api/v1/ai/status"]:
            assert raw.get(path).status_code == 401
            assert raw.get(path, headers={"x-ia-token": TOKEN}).status_code == 401
        with pytest.raises(WebSocketDisconnect), raw.websocket_connect("/ws/v1/live"):
            pytest.fail("anonymous socket opened")
        req = sign(raw.build_request("GET", "/api/v1/time"), TOKEN)
        assert raw.send(req).status_code == 200
        assert raw.send(req).status_code == 401
        for name in ["x-ia-digest", "x-ia-session", "x-ia-at", "x-ia-worker"]:
            r = sign(raw.build_request("GET", "/api/v1/time"), TOKEN)
            r.headers[name] = "0" * 64
            assert raw.send(r).status_code == 401
        r = sign(raw.build_request("GET", "/api/v1/time"), TOKEN)
        r.url = r.url.copy_with(query=b"extra=1")
        assert raw.send(r).status_code == 401


def test_reopen_nonce_store(tmp_path):
    db = tmp_path / "claims.sqlite"
    assert claim(db, "test", 123)
    assert not claim(db, "test", 125)
    assert claim(db, "test", 200)


def test_extras_and_duplicate_keys(client):
    assert client.get("/api/v1/time?extra=1").status_code == 422
    assert client.get("/api/v1/symbols/search?q=btc&q=eth").status_code == 422
    assert (
        client.post(
            "/api/v1/verdicts", content='{"x":1,"x":2}', headers={"content-type": "application/json"}
        ).status_code
        == 400
    )
    assert client.post("/api/v1/verdicts", content="{}").status_code == 415
    r = client.post("/api/v1/ai/providers", json={"preset": "openai", "unknown": "do-not-reflect"})
    assert r.status_code == 422 and "do-not-reflect" not in r.text


def test_destination_constraints():
    assert ai_destination("https://api.openai.com/v1")
    for url in [
        "https://api.openai.com.other.test",
        "http://localhost:8000",
        "https://127.0.0.1",
        "https://api.openai.com:443@other.test",
    ]:
        assert not ai_destination(url)
    with pytest.raises(OSError):
        asyncio.run(exchange_target(None, None, SimpleNamespace(url=URL("https://other.test"))))
    with pytest.raises(OSError):
        asyncio.run(no_redirect(None, None, None))


def test_signed_provider_update_and_read(client):
    url = "/api/v1/ai/providers"
    created = client.post(url, json={"preset": "openai", "label": "Sample"})
    assert created.status_code in (200, 201)
    pid = created.json()["id"]
    result = client.patch(url + "/" + pid, json={"label": "Synthetic", "model": "test", "enabled": False})
    assert result.status_code == 200
    row = client.app.state.ai_store.get_provider(pid)
    assert row["label"] == "Synthetic" and row["model"] == "test" and not row["enabled"]
    assert client.get("/api/v1/verdicts?symbol=BTC%2FUSDT").json()["verdicts"] == []


def test_job_quota(client):
    for _ in range(8):
        assert client.post("/api/v1/backtest", json={}).status_code == 422
    assert client.post("/api/v1/backtest", json={}).status_code == 429


def test_private_proxy_is_required_and_exact():
    assert checked_proxy("https://egress:3128", True) == "https://egress:3128"
    assert checked_proxy("http://egress:3128", False) == "http://egress:3128"
    for url in (None, "", "http://egress:3128", "https://external.invalid", "https://egress:3128/path"):
        with pytest.raises(RuntimeError):
            checked_proxy(url, True)
