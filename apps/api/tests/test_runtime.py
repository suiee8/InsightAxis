"""No production data or identity is required for the runtime checks."""

import asyncio
import importlib.util
import re
import secrets
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from insightaxis_api import wire_json
from insightaxis_api.alerts.push import endpoint_allowed
from insightaxis_api.boundary import PUBLIC
from insightaxis_api.main import create_app
from insightaxis_api.security import require_strong_keys


def test_anonymous_route_inventory(settings, fake, store):
    app = create_app(settings, providers={"binance": fake}, store=store)
    paths = app.openapi()["paths"]
    assert len(paths) > 30
    with TestClient(app, follow_redirects=False) as raw:
        for template, operations in paths.items():
            path = re.sub(r"\{[^}]+\}", "synthetic", template)
            for method in operations:
                if method not in ("get", "put", "post", "delete", "patch", "head", "options"):
                    continue
                result = raw.request(method.upper(), path)
                assert result.status_code == (200 if (method.upper(), path) in PUBLIC else 401), (
                    template,
                    method,
                )
        assert raw.post("/internal/session").status_code == 401


def test_private_startup_keys(settings):
    good = [SecretStr(secrets.token_hex(32)) for _ in range(3)]
    require_strong_keys(*good)
    for bad in [None, good[1], SecretStr("q" * 64), SecretStr("123456789abcdef" * 4)]:
        with pytest.raises(ValueError):
            require_strong_keys(bad, *good[1:])
    with pytest.raises(ValueError):
        create_app(settings.model_copy(update={"env": "production"}))


@pytest.mark.parametrize("text", ['{"a":1,"a":2}', "NaN", "1e999", r'"\ud800"', b"\xff"])
def test_reject_ambiguous_json(text):
    with pytest.raises(wire_json.JSONDecodeError):
        wire_json.loads(text)


def test_push_authority():
    for url in [
        "https://fcm.googleapis.com:8443/a",
        "https://user@fcm.googleapis.com/a",
        "https://fcm.googleapis.com/a#b",
        "https://[invalid",
    ]:
        assert not endpoint_allowed(url)


def test_gateway_policy(monkeypatch):
    path = Path(__file__).resolve().parents[3] / "deploy" / "egress.py"
    spec = importlib.util.spec_from_file_location("gateway", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.destination(b"CONNECT api.binance.com:443 HTTP/1.1") == ("api.binance.com", 443)
    for target in ["api.binance.com.attacker.test:443", "127.0.0.1:443", "api:8000", "api.openai.com:9443"]:
        with pytest.raises(ValueError):
            module.destination(f"CONNECT {target} HTTP/1.1".encode())

    async def resolve(*args, **kwargs):
        return [(0, 0, 0, "", ("127.0.0.1", 443))]

    async def check():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        with pytest.raises(ValueError):
            await module.connect("api.binance.com", 443)

    asyncio.run(check())
