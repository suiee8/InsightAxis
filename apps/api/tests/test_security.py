"""Local access protection: protected routes need the token, market data does not."""

from __future__ import annotations

import os
import stat
from collections.abc import Iterator
from pathlib import Path

import pytest
from pydantic import SecretStr

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.security import MIN_TOKEN_CHARS, load_api_token
from insightaxis_api.store import CandleStore

from .conftest import AUTH, TOKEN, FakeProvider
from .signed_client import Anonymous as TestClient

PROTECTED_GET = [
    "/api/v1/ops/status",
    "/api/v1/ai/presets",
    "/api/v1/ai/providers",
    "/api/v1/ai/status",
    "/api/v1/verdicts",
    "/api/v1/ledger",
    "/api/v1/ledger/calibration",
    "/api/v1/ledger/comparison",
    "/api/v1/backtest/strategies",
    "/api/v1/alerts/status",
    "/api/v1/alerts/rules",
    "/api/v1/alerts/events",
]
PROTECTED_WRITE = [
    ("POST", "/api/v1/ai/providers"),
    ("POST", "/api/v1/ai/complete"),
    ("PUT", "/api/v1/ai/chain"),
    ("POST", "/api/v1/verdicts"),
    ("POST", "/api/v1/ledger/resolve"),
    ("POST", "/api/v1/backtest"),
    ("POST", "/api/v1/alerts/rules"),
    ("POST", "/api/v1/alerts/fired"),
    ("POST", "/api/v1/alerts/test"),
    ("POST", "/api/v1/alerts/push/subscribe"),
    ("PUT", "/api/v1/alerts/rules/abc/state"),
    ("DELETE", "/api/v1/ai/providers/abc"),
    ("PATCH", "/api/v1/ai/providers/abc"),
    ("POST", "/api/v1/ai/providers/abc/test"),
]
OPEN_GET = [
    "/health",
    "/api/v1/time",
    "/api/v1/symbols/search?q=btc",
    "/api/v1/instrument?venue=binance&symbol=BTC/USDT",
]


@pytest.fixture
def anon(settings: Settings) -> Iterator[TestClient]:
    """A client that does not know the token."""
    with TestClient(
        create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    ) as c:
        yield c


def test_every_protected_route_refuses_a_missing_or_wrong_token(anon: TestClient) -> None:
    for path in PROTECTED_GET:
        assert anon.get(path).status_code == 401, path
        assert anon.get(path, headers={"x-ia-token": "wrong"}).status_code == 401, path
        assert anon.get(path, headers={"x-ia-token": TOKEN + "x"}).status_code == 401, path
    for method, path in PROTECTED_WRITE:
        assert anon.request(method, path, json={}).status_code == 401, (method, path)
        assert anon.request(method, path, json={}, headers={"x-ia-token": TOKEN[:-1]}).status_code == 401, (
            method,
            path,
        )


def test_the_refusal_says_nothing_and_comes_before_any_validation(anon: TestClient) -> None:
    marker = "fixture-" + "x" * 24
    r = anon.post("/api/v1/ai/providers", json={"preset": "nope", "key": marker})
    assert r.status_code == 401 and r.json() == {"detail": "unauthorized"}
    assert marker not in r.text and TOKEN not in r.text


def test_the_right_token_works(anon: TestClient) -> None:
    for path in PROTECTED_GET:
        assert anon.get(path, headers=AUTH).status_code == 200, path


def test_only_minimal_health_stays_open(anon: TestClient) -> None:
    for path in OPEN_GET:
        assert anon.get(path).status_code == (200 if path=="/health" else 401), path
    assert anon.get("/api/v1/candles?venue=binance&symbol=BTC/USDT&timeframe=1m&limit=5").status_code == 401


def test_a_foreign_origin_is_still_refused_with_a_valid_token(settings: Settings) -> None:
    with TestClient(
        create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:")),
        headers=AUTH,
    ) as c:
        assert (
            c.post(
                "/api/v1/ai/providers", json={"preset": "openai"}, headers={"origin": "https://evil.example"}
            ).status_code
            == 403
        )


def test_the_secret_key_is_never_in_a_refusal_and_the_token_never_in_a_log(
    settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level("DEBUG")
    with TestClient(
        create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    ) as c:
        c.get("/api/v1/ai/providers", headers={"x-ia-token": "guess-guess-guess-guess-guess"})
        c.get("/api/v1/ai/providers", headers=AUTH)
    assert all(TOKEN not in r.getMessage() and "guess-guess" not in r.getMessage() for r in caplog.records)


class TestTokenSource:
    def test_a_token_is_created_once_and_reused(self, tmp_path: Path) -> None:
        p = tmp_path / "t" / "api.token"
        a = load_api_token(None, p)
        assert len(a) >= 64 and load_api_token(None, p) == a
        if os.name != "nt":
            assert stat.S_IMODE(p.stat().st_mode) == 0o600

    def test_the_file_mode_can_be_widened_for_a_shared_volume(self, tmp_path: Path) -> None:
        p = tmp_path / "api.token"
        load_api_token(None, p, 0o640)
        if os.name != "nt":
            assert stat.S_IMODE(p.stat().st_mode) == 0o640

    def test_world_readable_tokens_are_rejected(self, tmp_path: Path) -> None:
        p = tmp_path / "api.token"
        with pytest.raises(ValueError, match="mode"):
            load_api_token(None, p, 0o644)
        assert not p.exists()

    @pytest.mark.skipif(os.name != "posix", reason="POSIX file permissions")
    def test_existing_token_permissions_tighten_without_rotation(self, tmp_path: Path) -> None:
        p = tmp_path / "api.token"
        token = load_api_token(None, p, 0o640)
        assert load_api_token(None, p) == token
        assert stat.S_IMODE(p.stat().st_mode) == 0o600

    def test_the_environment_wins_and_must_be_long_enough(self, tmp_path: Path) -> None:
        assert load_api_token("x" * MIN_TOKEN_CHARS, tmp_path / "a") == "x" * MIN_TOKEN_CHARS
        assert not (tmp_path / "a").exists()
        with pytest.raises(ValueError, match="at least"):
            load_api_token("short", tmp_path / "a")

    def test_a_damaged_token_file_fails_closed(self, tmp_path: Path) -> None:
        p = tmp_path / "api.token"
        p.write_text("tiny")
        with pytest.raises(FileExistsError):
            load_api_token(None,p)

    def test_the_app_creates_the_token_file_when_none_is_configured(self, settings: Settings) -> None:
        s = settings.model_copy(update={"api_token": None})
        with TestClient(
            create_app(s, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
        ) as c:
            tok = (s.data_dir / "api.token").read_text().strip()
            assert c.get("/api/v1/ai/status").status_code == 401
            assert c.get("/api/v1/ai/status", headers={"x-ia-token": tok}).status_code == 200
            assert s.api_token is None and SecretStr(tok).get_secret_value() == tok


class TestBodyLimit:
    def test_a_declared_oversize_body_is_refused_before_parsing(self, settings: Settings) -> None:
        s = settings.model_copy(update={"max_body_bytes": 20_000})
        with TestClient(
            create_app(s, providers={"binance": FakeProvider()}, store=CandleStore(":memory:")), headers=AUTH
        ) as c:
            big = '{"messages":[{"role":"user","content":"' + "x" * 50_000 + '"}]}'
            r = c.post("/api/v1/ai/complete", content=big, headers={"content-type": "application/json"})
            assert r.status_code == 413 and r.json() == {"detail": "request body too large"}
            ok = c.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
            assert ok.status_code == 200  # a normal body still works

    def test_a_chunked_body_that_grows_past_the_limit_is_refused(self, settings: Settings) -> None:
        s = settings.model_copy(update={"max_body_bytes": 20_000})
        with TestClient(
            create_app(s, providers={"binance": FakeProvider()}, store=CandleStore(":memory:")), headers=AUTH
        ) as c:

            def chunks() -> Iterator[bytes]:
                yield b'{"messages":[{"role":"user","content":"'
                for _ in range(10):
                    yield b"x" * 5000
                yield b'"}]}'

            r = c.post("/api/v1/ai/complete", content=chunks(), headers={"content-type": "application/json"})
            assert r.status_code == 413

    def test_reads_are_not_limited(self, settings: Settings) -> None:
        s = settings.model_copy(update={"max_body_bytes": 10_000})
        with TestClient(
            create_app(s, providers={"binance": FakeProvider()}, store=CandleStore(":memory:")), headers=AUTH
        ) as c:
            assert c.get("/api/v1/ai/presets").status_code == 200


def test_private_api_requires_token_for_market_reads(settings: Settings) -> None:
    import secrets

    key = secrets.token_hex(32)
    private = settings.model_copy(
        update={
            "app_mode": "private-host",
            "allowed_emails": "owner@example.test",
            "workspace_owner": "owner@example.test",
            "auth_secret": SecretStr(secrets.token_hex(32)),
            "api_token": SecretStr(key),
            "master_secret": SecretStr(secrets.token_hex(32)),
        }
    )
    with TestClient(
        create_app(private, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    ) as client:
        assert client.get("/health").json() == {"status": "ok", "mode": "private-host"}
        assert client.get("/api/v1/time").status_code == 401
        assert client.get("/api/v1/time", headers={"x-ia-token": key}).status_code == 401
        assert client.get("/api/v1/ops/status", headers={"x-ia-token": key}).status_code == 401
