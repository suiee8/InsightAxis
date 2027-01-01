"""BYOK AI: settings, key encryption, no-key-leak, Test connection, fallback chain, tool-calling gate.

No provider key exists in this environment, so every provider call here goes to a mock transport (or a local
aiohttp server). These tests show how InsightAxis behaves around the call. They do not show that any real provider
accepts the request. Only Test connection with a real key shows that.
"""

from __future__ import annotations

import json
import logging
import sqlite3
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest
from pydantic import SecretStr

from insightaxis_api.ai.client import (
    HttpResult,
    ProviderError,
    UnsafeUrl,
    aiohttp_transport,
    check_url,
    redact,
)
from insightaxis_api.ai.crypto import KeyBox, KeyDecryptError, load_master_secret
from insightaxis_api.ai.presets import BY_ID, CHECKS, PRESETS
from insightaxis_api.ai.service import AiService
from insightaxis_api.ai.store import AiStore
from insightaxis_api.config import Settings
from insightaxis_api.ledger.post_trade_review import validate_review
from insightaxis_api.main import create_app
from insightaxis_api.store import CandleStore

from .conftest import AUTH, FakeProvider
from .signed_client import TestClient

SENTINEL = "sk-SENTINEL-9f3a1c77d0e24b5aa1b2c3d4e5f60718"
SENTINEL2 = "sk-OTHERKEY-77aa88bb99cc00dd11ee22ff33445566"


class Mock:
    """A fake provider API. ``routes`` maps a URL suffix to a handler(request) -> (status, json)."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.routes: dict[str, Callable[[dict[str, Any]], tuple[int, Any]]] = {}
        self.raise_with: str | None = None

    async def __call__(
        self, method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
    ) -> HttpResult:
        req = {
            "method": method,
            "url": url,
            "headers": dict(headers),
            "json": json.loads(body) if body else None,
        }
        self.calls.append(req)
        if self.raise_with:
            raise RuntimeError(self.raise_with)
        for suffix, h in self.routes.items():
            if url.endswith(suffix):
                status, payload = h(req)
                return HttpResult(status, json.dumps(payload).encode())
        return HttpResult(404, b'{"error":{"message":"no route"}}')


def ok_models(*names: str) -> Callable[[dict[str, Any]], tuple[int, Any]]:
    return lambda r: (200, {"data": [{"id": n} for n in names]})


def chat_text(text: str = "ok") -> Callable[[dict[str, Any]], tuple[int, Any]]:
    return lambda r: (200, {"choices": [{"message": {"role": "assistant", "content": text}}]})


def chat_smart(text: str = "ok") -> Callable[[dict[str, Any]], tuple[int, Any]]:
    """Answers in text, or calls the tool when one is offered."""

    def h(r: dict[str, Any]) -> tuple[int, Any]:
        if "Reply with only this JSON" in str(r["json"]["messages"][-1]["content"]):
            return 200, {"choices": [{"message": {"role": "assistant", "content": '{"ok": true, "n": 3}'}}]}
        if r["json"].get("tools"):
            call = {
                "id": "c1",
                "type": "function",
                "function": {"name": "ping_tool", "arguments": '{"value":"x"}'},
            }
            return 200, {
                "choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [call]}}]
            }
        return 200, {"choices": [{"message": {"role": "assistant", "content": text}}]}

    return h


async def test_review_chain_uses_task_model_output_cap_and_retries_ungrounded_reply():
    store = AiStore(":memory:")
    mock = Mock()

    def respond(req):
        payload = req["json"]
        assert payload["max_completion_tokens"] == 2000
        answer = {"observations": ["invented" if payload["model"] == "review-first" else "evidence"], "hypotheses": []}
        return 200, {"choices": [{"message": {"content": json.dumps(answer)}}],
                     "usage": {"prompt_tokens": 50, "completion_tokens": 12}}

    mock.routes["/chat/completions"] = respond
    svc = AiService(store, KeyBox(b"A" * 32), mock, timeout_s=1, allow_private=False)
    providers = [svc.create({"preset": "openai", "model": "normal", "key": SENTINEL,
                             "task_models": {"post_trade_review": f"review-{name}"}})
                 for name in ("first", "second")]
    svc.set_task_chain("post_trade_review", [p["id"] for p in providers])
    messages = [{"role": "user", "content": "evidence"}]
    blocked = await svc.complete(messages, None, "post_trade_review")
    assert not blocked["ok"] and not mock.calls
    result = await svc.complete(messages, None, "post_trade_review",
                                review=lambda content: validate_review(content, {"evidence": 1}))
    assert result["validated_review"]["observations"] == ["evidence"]
    assert [req["json"]["model"] for req in mock.calls] == ["review-first", "review-second"]
    assert sum(row["tokens_in"] + row["tokens_out"] for row in store.usage_day(svc.limiter.day())) == 124
    store.close()


@pytest.fixture
def mock() -> Mock:
    m = Mock()
    m.routes["/models"] = ok_models("m-1", "m-2")
    m.routes["/chat/completions"] = chat_smart()
    return m


@pytest.fixture
def ai_client(settings: Settings, mock: Mock) -> Iterator[TestClient]:
    app = create_app(
        settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
    )
    with TestClient(app, headers=AUTH) as c:
        yield c


def make(c: TestClient, preset: str = "openai", **kw: Any) -> dict[str, Any]:
    body = {
        "preset": preset,
        "label": kw.pop("label", preset),
        "model": kw.pop("model", "m-1"),
        "key": kw.pop("key", SENTINEL),
        **kw,
    }
    r = c.post("/api/v1/ai/providers", json=body)
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


# ---- encryption ---------------------------------------------------------------------------------------


class TestCrypto:
    def test_roundtrip_and_nonce(self) -> None:
        box = KeyBox(b"0123456789abcdef-master")
        a, b = box.encrypt("p1", SENTINEL), box.encrypt("p1", SENTINEL)
        assert a != b
        assert SENTINEL.encode() not in a
        assert box.decrypt("p1", a) == SENTINEL

    def test_tamper_wrong_row_and_wrong_secret_fail(self) -> None:
        box = KeyBox(b"0123456789abcdef-master")
        blob = box.encrypt("p1", SENTINEL)
        flipped = blob[:-1] + bytes([blob[-1] ^ 1])
        with pytest.raises(KeyDecryptError):
            box.decrypt("p1", flipped)
        with pytest.raises(KeyDecryptError):
            box.decrypt("p2", blob)  # the ciphertext of one provider does not open as another
        with pytest.raises(KeyDecryptError):
            KeyBox(b"another-secret-0123456789").decrypt("p1", blob)
        with pytest.raises(KeyDecryptError):
            box.decrypt("p1", b"\x09" + blob[1:])

    def test_master_secret(self, tmp_path: Path) -> None:
        assert load_master_secret("x" * 20, tmp_path) == b"x" * 20
        with pytest.raises(ValueError):
            load_master_secret("short", tmp_path)
        a = load_master_secret(None, tmp_path)
        assert (tmp_path / "master.key").exists()
        assert load_master_secret(None, tmp_path) == a  # stable across restarts
        assert len(a) >= 64

    def test_the_database_file_never_holds_the_plaintext_key(
        self, ai_client: TestClient, settings: Settings
    ) -> None:
        make(ai_client)
        make(ai_client, "groq", key=SENTINEL2)
        ai_client.post("/api/v1/ai/providers", json={"preset": "mistral", "model": "m", "key": SENTINEL})
        for f in Path(settings.data_dir).glob("ai.sqlite*"):
            data = f.read_bytes()
            assert SENTINEL.encode() not in data
            assert SENTINEL2.encode() not in data
        db = sqlite3.connect(settings.ai_db_path)
        blobs = [r[0] for r in db.execute("SELECT key_enc FROM providers")]
        db.close()
        assert blobs and all(isinstance(b, bytes) and b[:1] == b"\x01" for b in blobs)

    def test_a_key_copied_to_another_row_is_unusable(
        self, ai_client: TestClient, settings: Settings, mock: Mock
    ) -> None:
        a = make(ai_client, label="a")
        b = make(ai_client, label="b", key=SENTINEL2)
        db = sqlite3.connect(settings.ai_db_path)
        enc_a = db.execute("SELECT key_enc FROM providers WHERE id=?", (a["id"],)).fetchone()[0]
        db.execute("UPDATE providers SET key_enc=? WHERE id=?", (enc_a, b["id"]))
        db.commit()
        db.close()
        r = ai_client.post(f"/api/v1/ai/providers/{b['id']}/test").json()
        assert r["ok"] is False
        assert "cannot be decrypted" in json.dumps(r)
        assert not mock.calls  # nothing was sent without a usable key


# ---- no key in responses, logs, or errors -----------------------------------------------------------


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.DEBUG)
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(record.getMessage() + " " + json.dumps(record.__dict__, default=str))


class TestNoLeak:
    def _exercise(self, c: TestClient, mock: Mock) -> list[str]:
        """Runs every endpoint and error path with a provider that echoes the key back in its errors."""
        bodies: list[str] = []

        def grab(r: Any) -> Any:
            bodies.append(r.text)
            return r

        p = grab(
            c.post("/api/v1/ai/providers", json={"preset": "openai", "model": "m-1", "key": SENTINEL})
        ).json()
        pid = p["id"]
        grab(c.get("/api/v1/ai/providers"))
        grab(c.get("/api/v1/ai/status"))
        grab(c.get("/api/v1/ai/presets"))
        grab(c.get(f"/api/v1/ai/providers/{pid}/models"))
        grab(c.post(f"/api/v1/ai/providers/{pid}/test"))
        grab(c.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]}))

        # The provider rejects the key and repeats it in the error, the way some APIs do.
        def echo(r: dict[str, Any]) -> tuple[int, Any]:
            return 401, {
                "error": {
                    "message": f"Incorrect API key provided: {SENTINEL}. Authorization: Bearer {SENTINEL}"
                }
            }

        mock.routes["/models"] = echo
        mock.routes["/chat/completions"] = echo
        grab(c.get(f"/api/v1/ai/providers/{pid}/models"))
        grab(c.post(f"/api/v1/ai/providers/{pid}/test"))
        grab(c.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]}))
        # The transport itself blows up with the key in the message.
        mock.raise_with = f"boom {SENTINEL}"
        grab(c.post(f"/api/v1/ai/providers/{pid}/test"))
        grab(c.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]}))
        grab(c.patch(f"/api/v1/ai/providers/{pid}", json={"model": "m-2", "key": SENTINEL2}))
        grab(c.patch(f"/api/v1/ai/providers/{pid}", json={"tool_calling_enabled": True}))
        grab(c.put("/api/v1/ai/chain", json={"order": [pid]}))
        grab(
            c.post(
                "/api/v1/ai/providers",
                json={"preset": "openai", "key": SENTINEL, "base_url": "http://169.254.169.254/"},
            )
        )
        grab(c.post("/api/v1/ai/providers", json={"preset": "nope", "key": SENTINEL}))
        return bodies

    def test_no_response_contains_a_key_or_a_hint_of_one(self, ai_client: TestClient, mock: Mock) -> None:
        bodies = self._exercise(ai_client, mock)
        assert len(bodies) > 15
        for b in bodies:
            assert SENTINEL not in b
            assert SENTINEL2 not in b
            assert SENTINEL[:12] not in b  # no prefix hint
            assert SENTINEL[-6:] not in b  # no last-characters hint
        listed = ai_client.get("/api/v1/ai/providers").json()["providers"][0]
        assert listed["key_set"] is True
        assert not any("key" in k and k not in ("key_set",) for k in listed)

    def test_no_log_line_contains_a_key(
        self, settings: Settings, mock: Mock, capsys: pytest.CaptureFixture[str]
    ) -> None:
        app = create_app(
            settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
        )
        cap = Capture()
        logging.getLogger().addHandler(cap)
        prev = logging.getLogger().level
        logging.getLogger().setLevel(logging.DEBUG)
        try:
            with TestClient(app, headers=AUTH) as c:
                self._exercise(c, mock)
        finally:
            logging.getLogger().removeHandler(cap)
            logging.getLogger().setLevel(prev)
        out = capsys.readouterr()
        text = "\n".join(cap.lines) + out.out + out.err
        assert "ai test" in text and "ai provider failed" in text  # the paths ran and logged
        assert SENTINEL not in text and SENTINEL2 not in text
        assert SENTINEL[:12] not in text

    def test_provider_errors_are_redacted_in_attempts(self, ai_client: TestClient, mock: Mock) -> None:
        make(ai_client)
        mock.routes["/chat/completions"] = lambda r: (401, {"error": {"message": f"bad key {SENTINEL}"}})
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["ok"] is False and out["code"] == "all_failed"
        assert out["attempts"][0]["error"].startswith("HTTP 401")
        assert SENTINEL not in json.dumps(out)
        assert "[redacted]" in out["attempts"][0]["error"]

    def test_redact_patterns(self) -> None:
        s = redact('Authorization: Bearer abcDEF123456 and "api_key": "zz12345678" and sk-abcdefghij12', [])
        assert "abcDEF123456" not in s and "zz12345678" not in s and "sk-abcdefghij12" not in s
        assert redact(f"x {SENTINEL} y", [SENTINEL]) == "x [redacted] y"

    def test_the_key_only_travels_in_the_auth_header_to_the_provider(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        make(ai_client)
        ai_client.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
        call = mock.calls[-1]
        assert call["headers"]["authorization"] == f"Bearer {SENTINEL}"
        assert SENTINEL not in call["url"]
        assert SENTINEL not in json.dumps(call["json"])


# ---- presets ---------------------------------------------------------------------------------------------


class TestPresets:
    def test_every_preset_reports_each_check(self, ai_client: TestClient) -> None:
        body = ai_client.get("/api/v1/ai/presets").json()
        assert len(body["presets"]) == len(PRESETS) >= 14
        for p in body["presets"]:
            assert set(p["checks"]) == set(CHECKS)
            assert p["verified"] == (not p["unverified_checks"])
            assert p["docs_checked"]
            assert "facet" not in json.dumps(p).lower()
            assert "default" not in p  # no vendor is preselected

    def test_unverified_marks(self) -> None:
        unverified = {p.id: p.unverified_checks for p in PRESETS if not p.verified}
        assert unverified == {
            "deepseek": ["models"],
            "xai": ["models", "chat"],
            "fireworks": ["models"],
            "azure": ["models"],
            "custom": list(CHECKS),
        }
        assert all(
            BY_ID[i].verified
            for i in (
                "openai",
                "gemini",
                "mistral",
                "groq",
                "together",
                "openrouter",
                "cloudflare",
                "anthropic",
                "ollama",
            )
        )

    def test_provider_specific_fields(self) -> None:
        assert [f.id for f in BY_ID["cloudflare"].fields] == ["account_id"]
        assert [f.id for f in BY_ID["azure"].fields] == ["resource"]
        assert [f.id for f in BY_ID["anthropic"].fields] == ["anthropic_version"]
        assert BY_ID["together"].base_url == "https://api.together.ai/v1"  # not the old api.together.xyz host
        assert BY_ID["ollama"].key_required is False and BY_ID["ollama"].local

    def test_a_new_provider_is_not_marked_working(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        assert p["tested_ok"] is False and p["last_test"] is None and p["tool_calling_enabled"] is False


# ---- wire format per preset -------------------------------------------------------------------------------


class TestWire:
    def test_openai_style(self, ai_client: TestClient, mock: Mock) -> None:
        p = make(ai_client, "openai")
        ai_client.get(f"/api/v1/ai/providers/{p['id']}/models")
        ai_client.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
        urls = [c["url"] for c in mock.calls]
        assert urls == ["https://api.openai.com/v1/models", "https://api.openai.com/v1/chat/completions"]
        assert mock.calls[0]["method"] == "GET" and mock.calls[1]["method"] == "POST"
        assert mock.calls[1]["json"]["model"] == "m-1"

    def test_cloudflare_account_id_in_both_urls(self, ai_client: TestClient, mock: Mock) -> None:
        mock.routes["/models/search"] = lambda r: (
            200,
            {"result": [{"name": "@cf/meta/llama"}, {"name": "@cf/x/y"}]},
        )
        acct = "a" * 32
        p = make(ai_client, "cloudflare", fields={"account_id": acct}, model="@cf/meta/llama")
        assert p["base_url"] == f"https://api.cloudflare.com/client/v4/accounts/{acct}/ai/v1"
        models = ai_client.get(f"/api/v1/ai/providers/{p['id']}/models").json()["models"]
        assert models == ["@cf/meta/llama", "@cf/x/y"]
        assert (
            mock.calls[0]["url"] == f"https://api.cloudflare.com/client/v4/accounts/{acct}/ai/models/search"
        )
        ai_client.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
        assert mock.calls[1]["url"].endswith(f"/accounts/{acct}/ai/v1/chat/completions")

    def test_cloudflare_needs_an_account_id_and_rejects_path_tricks(self, ai_client: TestClient) -> None:
        r = ai_client.post(
            "/api/v1/ai/providers", json={"preset": "cloudflare", "model": "m", "key": SENTINEL}
        )
        assert r.status_code == 422 and "account ID" in r.json()["detail"]
        r = ai_client.post(
            "/api/v1/ai/providers",
            json={
                "preset": "cloudflare",
                "model": "m",
                "key": SENTINEL,
                "fields": {"account_id": "x/../../evil"},
            },
        )
        assert r.status_code == 422

    def test_azure_uses_the_api_key_header(self, ai_client: TestClient, mock: Mock) -> None:
        p = make(ai_client, "azure", fields={"resource": "my-res"}, model="my-deployment")
        assert p["base_url"] == "https://my-res.openai.azure.com/openai/v1"
        ai_client.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
        h = mock.calls[0]["headers"]
        assert h["api-key"] == SENTINEL and "authorization" not in h
        # No verified model-list endpoint: the API says so instead of guessing one.
        r = ai_client.get(f"/api/v1/ai/providers/{p['id']}/models")
        assert r.status_code == 502 and "no verified model-list" in r.json()["detail"]

    def test_ollama_sends_no_auth_and_needs_no_key(self, ai_client: TestClient, mock: Mock) -> None:
        r = ai_client.post("/api/v1/ai/providers", json={"preset": "ollama", "model": "llama3"})
        assert r.status_code == 201 and r.json()["key_set"] is False
        ai_client.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "hi"}]})
        assert mock.calls[0]["url"] == "http://localhost:11434/v1/chat/completions"
        assert "authorization" not in mock.calls[0]["headers"]

    def test_anthropic_protocol_translation(self, ai_client: TestClient, mock: Mock) -> None:
        def messages(r: dict[str, Any]) -> tuple[int, Any]:
            if r["json"].get("tools"):
                return 200, {
                    "content": [
                        {"type": "text", "text": "calling"},
                        {"type": "tool_use", "id": "tu1", "name": "ping_tool", "input": {"value": "x"}},
                    ]
                }
            return 200, {"content": [{"type": "text", "text": "ok"}]}

        mock.routes["/v1/messages"] = messages
        make(ai_client, "anthropic", model="claude-x")
        msgs = [{"role": "system", "content": "SYS"}, {"role": "user", "content": "hi"}]
        out = ai_client.post("/api/v1/ai/complete", json={"messages": msgs}).json()
        assert out["message"] == {"role": "assistant", "content": "ok"}
        c = mock.calls[0]
        assert c["url"] == "https://api.anthropic.com/v1/messages"
        assert c["headers"]["anthropic-version"] == BY_ID["anthropic"].fields[0].default
        assert c["headers"]["authorization"] == f"Bearer {SENTINEL}"
        assert c["json"]["system"] == "SYS" and c["json"]["messages"] == [{"role": "user", "content": "hi"}]
        assert c["json"]["max_tokens"] > 0
        # Tool round trip: OpenAI-shaped tool calls in, Anthropic tool_use / tool_result blocks out.
        tool = {
            "type": "function",
            "function": {
                "name": "ping_tool",
                "description": "d",
                "parameters": {"type": "object", "properties": {}},
            },
        }
        ai_client.patch(f"/api/v1/ai/providers/{out['provider']['id']}", json={"enabled": True})
        p = ai_client.get("/api/v1/ai/providers").json()["providers"][0]
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["ok"] and t["tool_check_passed"]
        ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True})
        r = ai_client.post("/api/v1/ai/complete", json={"messages": msgs, "tools": [tool]}).json()
        assert r["message"]["tool_calls"][0]["function"] == {
            "name": "ping_tool",
            "arguments": '{"value":"x"}',
        }
        follow = [
            *msgs,
            {"role": "assistant", "content": None, "tool_calls": r["message"]["tool_calls"]},
            {"role": "tool", "tool_call_id": "tu1", "content": "result"},
        ]
        ai_client.post("/api/v1/ai/complete", json={"messages": follow, "tools": [tool]})
        sent = mock.calls[-1]["json"]
        assert sent["tools"][0]["input_schema"] == {"type": "object", "properties": {}}
        assert sent["messages"][1]["content"][0]["type"] == "tool_use"
        assert sent["messages"][2] == {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "tu1", "content": "result"}],
        }


# ---- Test connection -------------------------------------------------------------------------------------


class TestConnection:
    def test_all_four_checks_pass(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert [c["id"] for c in t["checks"]] == ["models", "chat", "json", "tools"]
        assert [c["status"] for c in t["checks"]] == ["passed"] * 4
        assert t["ok"] and t["tool_check_passed"] and t["json_check_passed"] and t["model"] == "m-1"
        got = ai_client.get("/api/v1/ai/providers").json()["providers"][0]
        assert got["tested_ok"] is True and got["last_test"]["at"] > 0

    def test_a_failed_chat_is_not_ok_and_skips_the_tool_check(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        mock.routes["/chat/completions"] = lambda r: (401, {"error": {"message": "invalid key"}})
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["ok"] is False and t["tool_check_passed"] is False
        assert {c["id"]: c["status"] for c in t["checks"]} == {
            "models": "passed",
            "chat": "failed",
            "json": "skipped",
            "tools": "skipped",
        }
        assert ai_client.get("/api/v1/ai/providers").json()["providers"][0]["tested_ok"] is False

    def test_text_instead_of_a_tool_call_fails_only_the_tool_check(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        mock.routes["/chat/completions"] = chat_text("ok")
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["ok"] is True and t["tool_check_passed"] is False

    def test_a_model_list_failure_does_not_fail_chat(self, ai_client: TestClient, mock: Mock) -> None:
        mock.routes["/models"] = lambda r: (404, {"error": {"message": "not found"}})
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["checks"][0]["status"] == "failed" and t["ok"] is True

    def test_missing_key_and_missing_model(self, ai_client: TestClient, mock: Mock) -> None:
        r = ai_client.post("/api/v1/ai/providers", json={"preset": "openai", "model": "m"}).json()
        t = ai_client.post(f"/api/v1/ai/providers/{r['id']}/test").json()
        assert t["ok"] is False and "No key saved" in json.dumps(t)
        r2 = make(ai_client, "groq", model="")
        t2 = ai_client.post(f"/api/v1/ai/providers/{r2['id']}/test").json()
        assert t2["ok"] is False and "Choose a model" in json.dumps(t2)
        assert not [c for c in mock.calls if "chat/completions" in c["url"]]

    def test_unknown_provider(self, ai_client: TestClient) -> None:
        assert ai_client.post("/api/v1/ai/providers/nope/test").status_code == 404


# ---- fallback chain ---------------------------------------------------------------------------------------


class TestChain:
    def _three(self, c: TestClient, mock: Mock) -> list[str]:
        ids = [make(c, p, label=p, model=f"{p}-model")["id"] for p in ("openai", "groq", "mistral")]

        def by_host(r: dict[str, Any]) -> tuple[int, Any]:
            if urlsplit(r["url"]).hostname == "api.openai.com":
                return 500, {"error": {"message": "overloaded"}}
            if urlsplit(r["url"]).hostname == "api.groq.com":
                return 200, {"choices": [{"message": {"role": "assistant", "content": "from groq"}}]}
            return 200, {"choices": [{"message": {"role": "assistant", "content": "from mistral"}}]}

        mock.routes["/chat/completions"] = by_host
        return ids

    def test_first_failure_falls_through_in_order_and_is_recorded(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        ids = self._three(ai_client, mock)
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["ok"] and out["message"]["content"] == "from groq"
        assert out["provider"] == {"id": ids[1], "label": "groq", "preset": "groq", "model": "groq-model"}
        assert [(a["provider"], a["ok"]) for a in out["attempts"]] == [("openai", False), ("groq", True)]
        assert out["attempts"][0]["error"] == "HTTP 500: overloaded"
        assert len(mock.calls) == 2  # mistral was never called

    def test_reordering_and_disabling(self, ai_client: TestClient, mock: Mock) -> None:
        ids = self._three(ai_client, mock)
        r = ai_client.put("/api/v1/ai/chain", json={"order": [ids[2], ids[1], ids[0]]})
        assert [p["label"] for p in r.json()["providers"]] == ["mistral", "groq", "openai"]
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["message"]["content"] == "from mistral" and len(out["attempts"]) == 1
        ai_client.patch(f"/api/v1/ai/providers/{ids[2]}", json={"enabled": False})
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["message"]["content"] == "from groq"
        assert ai_client.get("/api/v1/ai/status").json()["chain"][0]["label"] == "groq"

    def test_bad_orders_are_rejected(self, ai_client: TestClient, mock: Mock) -> None:
        ids = self._three(ai_client, mock)
        assert ai_client.put("/api/v1/ai/chain", json={"order": [ids[0], ids[0]]}).status_code == 422
        assert ai_client.put("/api/v1/ai/chain", json={"order": ["ghost"]}).status_code == 422

    def test_all_fail_and_nothing_configured(self, ai_client: TestClient, mock: Mock) -> None:
        body = {"messages": [{"role": "user", "content": "x"}]}
        out = ai_client.post("/api/v1/ai/complete", json=body).json()
        assert out == {
            "ok": False,
            "code": "no_provider",
            "error": "No AI provider is configured and enabled.",
            "attempts": [],
        }
        self._three(ai_client, mock)
        mock.routes["/chat/completions"] = lambda r: (503, {"error": {"message": "down"}})
        out = ai_client.post("/api/v1/ai/complete", json=body).json()
        assert out["ok"] is False and out["code"] == "all_failed" and len(out["attempts"]) == 3
        mock.raise_with = "connection reset"
        out = ai_client.post("/api/v1/ai/complete", json=body).json()
        assert [a["error"] for a in out["attempts"]] == ["request failed (RuntimeError)"] * 3

    def test_a_provider_without_a_key_or_model_is_skipped(self, ai_client: TestClient, mock: Mock) -> None:
        ai_client.post("/api/v1/ai/providers", json={"preset": "openai", "model": "m"})  # no key
        ai_client.post("/api/v1/ai/providers", json={"preset": "groq", "key": SENTINEL})  # no model
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["code"] == "no_provider" and not mock.calls

    def test_empty_answers_count_as_failures(self, ai_client: TestClient, mock: Mock) -> None:
        make(ai_client)
        mock.routes["/chat/completions"] = lambda r: (
            200,
            {"choices": [{"message": {"role": "assistant", "content": ""}}]},
        )
        out = ai_client.post(
            "/api/v1/ai/complete", json={"messages": [{"role": "user", "content": "x"}]}
        ).json()
        assert out["ok"] is False and "empty" in out["attempts"][0]["error"]


# ---- tool-calling gate ----------------------------------------------------------------------------------


TOOL = {
    "type": "function",
    "function": {
        "name": "get_snapshot",
        "description": "d",
        "parameters": {"type": "object", "properties": {}},
    },
}
MSG = {"messages": [{"role": "user", "content": "x"}]}


class TestToolGate:
    def test_refused_by_default(self, ai_client: TestClient, mock: Mock) -> None:
        make(ai_client)
        out = ai_client.post("/api/v1/ai/complete", json={**MSG, "tools": [TOOL]}).json()
        assert out["ok"] is False and out["code"] == "tools_not_allowed"
        assert not [c for c in mock.calls if c["json"] and c["json"].get("tools")]

    def test_cannot_be_enabled_before_a_passed_check(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        r = ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True})
        assert r.status_code == 422 and "Test connection" in r.json()["detail"]

    def test_cannot_be_enabled_after_a_failed_check(self, ai_client: TestClient, mock: Mock) -> None:
        mock.routes["/chat/completions"] = chat_text("ok")
        p = make(ai_client)
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        assert (
            ai_client.patch(
                f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True}
            ).status_code
            == 422
        )

    def test_enabled_and_passed_allows_tools_and_only_for_that_provider(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        a = make(ai_client, "openai", label="a")
        b = make(ai_client, "groq", label="b")
        ai_client.post(f"/api/v1/ai/providers/{b['id']}/test")
        r = ai_client.patch(f"/api/v1/ai/providers/{b['id']}", json={"tool_calling_enabled": True})
        assert r.status_code == 200 and r.json()["tool_calling_eligible"] is True
        assert ai_client.get("/api/v1/ai/status").json()["tools_eligible"] == 1
        mock.calls.clear()
        out = ai_client.post("/api/v1/ai/complete", json={**MSG, "tools": [TOOL]}).json()
        assert out["ok"] and out["provider"]["id"] == b["id"]
        # The first provider was skipped for tools.
        assert all(urlsplit(c["url"]).hostname == "api.groq.com" for c in mock.calls)
        # Passed but not enabled: still refused.
        ai_client.post(f"/api/v1/ai/providers/{a['id']}/test")
        ai_client.patch(f"/api/v1/ai/providers/{b['id']}", json={"tool_calling_enabled": False})
        out = ai_client.post("/api/v1/ai/complete", json={**MSG, "tools": [TOOL]}).json()
        assert out["code"] == "tools_not_allowed"

    def test_changing_the_model_key_or_address_revokes_it(self, ai_client: TestClient) -> None:
        for change in ({"model": "m-2"}, {"key": SENTINEL2}, {"base_url": "https://example.test/v1"}):
            p = make(
                ai_client, "custom", base_url="https://api.example.test/v1", label="c" + next(iter(change))
            )
            ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
            assert (
                ai_client.patch(
                    f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True}
                ).status_code
                == 200
            )
            r = ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json=change).json()
            assert r["tool_calling_enabled"] is False and r["last_test"] is None and r["tested_ok"] is False

    def test_a_later_failed_test_turns_it_off(self, ai_client: TestClient, mock: Mock) -> None:
        p = make(ai_client)
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True})
        mock.routes["/chat/completions"] = chat_text("ok")
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        got = ai_client.get("/api/v1/ai/providers").json()["providers"][0]
        assert got["tool_calling_enabled"] is False and got["tool_calling_eligible"] is False


# ---- URL safety, origin guard, validation ---------------------------------------------------------------


class TestSafety:
    @pytest.mark.parametrize(
        "url",
        [
            "http://169.254.169.254/latest/meta-data",
            "https://169.254.169.254/v1",
            "http://metadata.google.internal/",
            "https://[fe80::1]/v1",
            "https://0.0.0.0/v1",
            "http://example.com/v1",
            "ftp://example.com/v1",
            "https://user:pass@example.com/v1",
            "https://192.168.1.10/v1",
            "https://10.0.0.5/v1",
            "https:///v1",
        ],
    )
    def test_rejected(self, url: str) -> None:
        with pytest.raises(UnsafeUrl):
            check_url(url, allow_private=False)

    @pytest.mark.parametrize(
        "url",
        [
            "https://api.openai.com/v1",
            "http://localhost:11434/v1",
            "http://127.0.0.1:11434/v1",
            "http://host.docker.internal:11434/v1",
            "https://[::1]:8443/v1",
        ],
    )
    def test_accepted(self, url: str) -> None:
        check_url(url, allow_private=False)

    def test_private_networks_need_the_switch_and_metadata_never_passes(self) -> None:
        check_url("http://192.168.1.10:11434/v1", allow_private=True)
        check_url("https://10.0.0.5/v1", allow_private=True)
        for u in ("http://169.254.169.254/", "https://[fe80::1]/", "http://metadata.google.internal/"):
            with pytest.raises(UnsafeUrl):
                check_url(u, allow_private=True)

    def test_creating_a_provider_with_a_bad_url_is_refused(self, ai_client: TestClient) -> None:
        r = ai_client.post(
            "/api/v1/ai/providers",
            json={"preset": "custom", "model": "m", "base_url": "http://169.254.169.254/v1"},
        )
        assert r.status_code == 422 and "not allowed" in r.json()["detail"]
        r = ai_client.post("/api/v1/ai/providers", json={"preset": "custom", "model": "m"})
        assert r.status_code == 422  # custom needs a base URL
        assert ai_client.get("/api/v1/ai/providers").json()["providers"] == []

    def test_origin_guard(self, ai_client: TestClient) -> None:
        body = {"preset": "openai", "model": "m", "key": SENTINEL}
        assert (
            ai_client.post(
                "/api/v1/ai/providers", json=body, headers={"origin": "https://evil.example"}
            ).status_code
            == 403
        )
        assert (
            ai_client.post(
                "/api/v1/ai/complete", json=MSG, headers={"origin": "http://localhost:9999"}
            ).status_code
            == 403
        )
        assert (
            ai_client.post(
                "/api/v1/ai/providers", json=body, headers={"origin": "http://localhost:3000"}
            ).status_code
            == 201
        )
        assert (
            ai_client.post("/api/v1/ai/providers", json=body).status_code == 201
        )  # server-to-server: no Origin
        assert (
            ai_client.get("/api/v1/ai/providers", headers={"origin": "https://evil.example"}).status_code
            == 200
        )  # reads carry no secrets
        assert ai_client.get("/api/v1/ai/providers").json()["providers"][0]["key_set"] is True

    def test_input_validation(self, ai_client: TestClient) -> None:
        post = ai_client.post
        assert post("/api/v1/ai/providers", json={"preset": "openai", "key": "has space"}).status_code == 422
        assert post("/api/v1/ai/providers", json={"preset": "openai", "key": "x" * 5000}).status_code == 422
        assert post("/api/v1/ai/providers", json={"preset": "openai", "surprise": 1}).status_code == 422
        assert post("/api/v1/ai/complete", json={"messages": []}).status_code == 422
        big = {"messages": [{"role": "user", "content": "x" * 310_000}]}
        assert post("/api/v1/ai/complete", json=big).status_code == 413

    def test_key_update_and_clear(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        assert (
            ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"label": "renamed"}).json()["key_set"]
            is True
        )
        r = ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"clear_key": True}).json()
        assert r["key_set"] is False
        assert ai_client.delete(f"/api/v1/ai/providers/{p['id']}").status_code == 204
        assert ai_client.delete(f"/api/v1/ai/providers/{p['id']}").status_code == 404


# ---- verdict storage ------------------------------------------------------------------------------------


class TestVerdicts:
    def v(self, i: str = "v1", **kw: Any) -> dict[str, Any]:
        base = {
            "id": i,
            "createdAt": 1000,
            "symbol": "BTC/USDT",
            "venue": "binance",
            "timeframe": "1h",
            "source": "engine",
            "provider": None,
            "bias": "neutral",
            "packetHash": "a" * 64,
            "summary": "s",
        }
        return {**base, **kw}

    def test_save_list_get_and_provider_is_kept(self, ai_client: TestClient) -> None:
        prov = {"id": "p", "label": "Groq", "preset": "groq", "model": "llama"}
        assert (
            ai_client.post("/api/v1/verdicts", json=self.v("v1", source="model", provider=prov)).status_code
            == 201
        )
        assert (
            ai_client.post(
                "/api/v1/verdicts", json=self.v("v2", createdAt=2000, symbol="ETH/USDT")
            ).status_code
            == 201
        )
        got = ai_client.get("/api/v1/verdicts/v1").json()
        assert got["provider"] == prov and got["source"] == "model"
        assert [v["id"] for v in ai_client.get("/api/v1/verdicts").json()["verdicts"]] == ["v2", "v1"]
        assert [v["id"] for v in ai_client.get("/api/v1/verdicts?symbol=BTC%2FUSDT").json()["verdicts"]] == [
            "v1"
        ]
        assert ai_client.get("/api/v1/verdicts/nope").status_code == 404

    def test_oversized_verdicts_and_foreign_origins_are_refused(self, ai_client: TestClient) -> None:
        assert ai_client.post("/api/v1/verdicts", json=self.v(summary="x" * 500_000)).status_code == 413
        assert (
            ai_client.post(
                "/api/v1/verdicts", json=self.v(), headers={"origin": "https://evil.example"}
            ).status_code
            == 403
        )


# ---- the real transport -----------------------------------------------------------------------------------


class TestAiohttpTransport:
    async def test_sends_headers_does_not_follow_redirects_and_blocks_metadata(self) -> None:
        from aiohttp import web

        seen: dict[str, Any] = {}

        async def echo(req: web.Request) -> web.Response:
            seen["auth"] = req.headers.get("authorization")
            seen["body"] = await req.json()
            return web.json_response({"ok": True})

        async def redirect(req: web.Request) -> web.Response:
            raise web.HTTPFound("http://169.254.169.254/steal")

        app = web.Application()
        app.router.add_post("/echo", echo)
        app.router.add_get("/redir", redirect)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]  # type: ignore[union-attr]
        try:
            send = aiohttp_transport(allow_private=False, destination=lambda url: url.startswith((f"http://127.0.0.1:{port}/","http://127.0.0.1:9/")))
            r = await send(
                "POST",
                f"http://127.0.0.1:{port}/echo",
                {"authorization": "Bearer abc", "content-type": "application/json"},
                b'{"a":1}',
                5,
            )
            assert r.status == 200 and seen == {"auth": "Bearer abc", "body": {"a": 1}}
            r = await send("GET", f"http://127.0.0.1:{port}/redir", {}, None, 5)
            assert (
                r.status == 302
            )  # returned as is: the Authorization header never reaches the redirect target
            with pytest.raises(UnsafeUrl):
                await send("GET", "http://169.254.169.254/latest", {}, None, 2)
            with pytest.raises(UnsafeUrl):
                await send("GET", "http://example.com/", {}, None, 2)
            with pytest.raises(ProviderError):
                await send("GET", "http://127.0.0.1:9/", {}, None, 2)  # nothing listens on port 9
        finally:
            await runner.cleanup()


def test_provider_data_survives_a_restart(settings: Settings, mock: Mock) -> None:
    app = create_app(
        settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
    )
    with TestClient(app, headers=AUTH) as c:
        pid = make(c)["id"]
    app2 = create_app(
        settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
    )
    with TestClient(app2, headers=AUTH) as c2:
        got = c2.get("/api/v1/ai/providers").json()["providers"]
        assert [p["id"] for p in got] == [pid] and got[0]["key_set"] is True
        out = c2.post("/api/v1/ai/complete", json=MSG).json()
        assert out["ok"]  # the key decrypts after a restart (master key was kept)
        assert mock.calls[-1]["headers"]["authorization"] == f"Bearer {SENTINEL}"


class TestMasterSecretWarning:
    def test_status_and_log_say_when_the_secret_is_generated(
        self, settings: Settings, mock: Mock, caplog: pytest.LogCaptureFixture
    ) -> None:
        app = create_app(
            settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
        )
        cap = Capture()
        logging.getLogger().addHandler(cap)
        try:
            with TestClient(app, headers=AUTH) as c:
                assert c.get("/api/v1/ai/status").json()["master_secret"] == "generated"  # noqa: S105
        finally:
            logging.getLogger().removeHandler(cap)
        assert any("IA_MASTER_SECRET is not set" in line for line in cap.lines)

    def test_no_warning_when_the_secret_is_set(self, settings: Settings, mock: Mock) -> None:
        s = settings.model_copy(update={"master_secret": SecretStr("x" * 24)})
        app = create_app(
            s, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=mock
        )
        cap = Capture()
        logging.getLogger().addHandler(cap)
        try:
            with TestClient(app, headers=AUTH) as c:
                assert c.get("/api/v1/ai/status").json()["master_secret"] == "env"  # noqa: S105
        finally:
            logging.getLogger().removeHandler(cap)
        assert not any("IA_MASTER_SECRET is not set" in line for line in cap.lines)
        assert not (s.data_dir / "master.key").exists()


def test_compose_publishes_ports_on_loopback_only() -> None:
    import re

    text = (Path(__file__).resolve().parents[3] / "docker-compose.yml").read_text(encoding="utf-8")
    ports = re.findall(r'^\s*-\s*"([^"]*:\d+:\d+)"', text, flags=re.M)
    assert ports == ["127.0.0.1:3000:3000"]
    assert all(p.startswith("127.0.0.1:") for p in ports), ports
