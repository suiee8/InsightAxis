# ruff: noqa: E501, F811
"""Phase 9.2: rate limits and budgets, per-task models and chains, streaming, Test connection JSON and context checks,
environment import, the new presets and the settings migration.

As in test_ai.py, every provider call goes to a mock transport. These tests show how InsightAxis behaves around the call
(it refuses to send when a limit is reached, counts what it sent, never returns a key). They do not show that any real
provider accepts the request.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest

from insightaxis_api.ai.client import ProviderError, _sse_events
from insightaxis_api.ai.limits import DEFAULT_BUDGETS, Limiter, LimitError, clean_limit, estimate_tokens
from insightaxis_api.ai.presets import BY_ID, ENV_KEYS, PRESETS
from insightaxis_api.ai.service import _json_reply
from insightaxis_api.ai.store import AiStore
from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.store import CandleStore

from .conftest import AUTH, FakeProvider
from .signed_client import TestClient
from .test_ai import SENTINEL, Mock, ai_client, chat_smart, chat_text, make, mock  # noqa: F401

DAY = 86_400.0


class Clock:
    def __init__(self, t: float = 1_800_000_000.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


@pytest.fixture
def clock(ai_client: TestClient) -> Clock:
    c = Clock()
    ai_client.app.state.ai.limiter.clock = c  # type: ignore[attr-defined]
    return c


def complete(c: TestClient, text: str = "hello", **kw: Any) -> dict[str, Any]:
    r = c.post("/api/v1/ai/complete", json={"messages": [{"role": "user", "content": text}], **kw})
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]


def usage(c: TestClient) -> dict[str, Any]:
    return c.get("/api/v1/ai/usage").json()  # type: ignore[no-any-return]


def chat_calls(mock: Mock) -> list[dict[str, Any]]:
    return [c for c in mock.calls if c["url"].endswith("/chat/completions")]


# ---- the limiter itself ------------------------------------------------------------------------------------


class TestLimiter:
    def test_clean_limit(self) -> None:
        assert clean_limit(None, "x") is None
        assert clean_limit(5, "x") == 5
        for bad in (0, -1, 10_000_001, True, 1.5, "5"):
            with pytest.raises(LimitError):
                clean_limit(bad, "x")
        with pytest.raises(LimitError):
            clean_limit(None, "x", allow_none=False)

    def test_estimate(self) -> None:
        assert estimate_tokens([{"role": "user", "content": "a" * 400}]) == 100
        assert estimate_tokens([{"role": "user", "content": ""}]) == 1

    def test_defaults_and_persisted_budgets(self, tmp_path: Path) -> None:
        store = AiStore(tmp_path / "ai.sqlite")
        lim = Limiter(store)
        assert lim.budgets() == DEFAULT_BUDGETS
        lim.set_budgets({"daily_requests": 7, "daily_tokens": None})
        again = Limiter(AiStore(tmp_path / "ai.sqlite"))
        assert again.budgets() == {"daily_requests": 7, "daily_tokens": None}
        with pytest.raises(LimitError):
            lim.set_budgets({"daily_requests": 0})
        with pytest.raises(LimitError):
            lim.set_budgets({"nonsense": 1})
        assert lim.budgets()["daily_requests"] == 7  # a rejected change changes nothing

    def test_per_minute_window_slides(self) -> None:
        clk = Clock()
        lim = Limiter(AiStore(":memory:"), clk)
        row = {"id": "p1", "rpm": 2, "rpd": None, "tpd": None}
        assert lim.provider_block(row, 1) is None
        lim.reserve("p1")
        clk.t += 10
        lim.reserve("p1")
        why = lim.provider_block(row, 1)
        assert why and "per minute" in why and "50 s" in why
        clk.t += 50  # the first request is now 60 s old
        assert lim.provider_block(row, 1) is None

    def test_daily_limits_reset_at_utc_midnight(self) -> None:
        clk = Clock(1_800_000_000.0 - (1_800_000_000.0 % DAY) + DAY - 5)  # 5 s before midnight UTC
        lim = Limiter(AiStore(":memory:"), clk)
        row = {"id": "p1", "rpm": None, "rpd": 2, "tpd": 100}
        lim.reserve("p1")
        lim.record("p1", tokens_in=60, tokens_out=30, estimated=False)
        assert lim.provider_block(row, 5) is None
        assert lim.provider_block(row, 11) and "tokens per day" in (lim.provider_block(row, 11) or "")
        lim.reserve("p1")
        assert "requests per day" in (lim.provider_block(row, 1) or "")
        clk.t += 10  # past midnight
        assert lim.provider_block(row, 1) is None
        assert lim.today()["total"]["requests"] == 0

    def test_global_budgets(self) -> None:
        lim = Limiter(AiStore(":memory:"), Clock())
        lim.set_budgets({"daily_requests": 2, "daily_tokens": 1000})
        assert lim.global_block(100) is None
        lim.reserve("a")
        lim.record("a", tokens_in=600, tokens_out=300, estimated=False)
        assert "token budget" in (lim.global_block(200) or "")  # 900 + 200 would pass 1000
        assert lim.global_block(100) is None
        lim.reserve("b")
        assert "request budget" in (lim.global_block(1) or "")
        lim.set_budgets({"daily_requests": None})
        assert lim.global_block(1) is None  # an explicit "no limit"


# ---- enforcement through the service -----------------------------------------------------------------------


class TestEnforcement:
    def test_a_provider_at_its_rpm_is_skipped_and_the_next_one_answers(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        a = make(ai_client, "openai", label="A", rpm=2)
        make(ai_client, "groq", label="B")
        for _ in range(2):
            assert complete(ai_client)["provider"]["id"] == a["id"]
        n = len(chat_calls(mock))
        third = complete(ai_client)
        assert third["ok"] and third["provider"]["label"] == "B"
        skipped = third["attempts"][0]
        assert skipped["provider"] == "A" and skipped["skipped"] is True and "per minute" in skipped["error"]
        assert len(chat_calls(mock)) == n + 1  # only B was called
        clock.t += 61
        assert complete(ai_client)["provider"]["label"] == "A"

    def test_every_provider_limited_sends_nothing(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        make(ai_client, "openai", label="A", rpd=1)
        make(ai_client, "groq", label="B", rpd=1)
        complete(ai_client)
        complete(ai_client)
        n = len(chat_calls(mock))
        out = complete(ai_client)
        assert out["ok"] is False and out["code"] == "rate_limited"
        assert all(a["skipped"] for a in out["attempts"])
        assert len(chat_calls(mock)) == n

    def test_the_daily_request_budget_stops_everything(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        make(ai_client, "openai", label="A")
        make(ai_client, "groq", label="B")
        assert ai_client.put("/api/v1/ai/budgets", json={"daily_requests": 2}).status_code == 200
        complete(ai_client)
        complete(ai_client)
        n = len(mock.calls)
        out = complete(ai_client)
        assert out["ok"] is False and out["code"] == "budget_exhausted" and "request budget" in out["error"]
        assert len(mock.calls) == n  # nothing was sent, not even to the second provider
        u = usage(ai_client)
        assert u["used"]["requests"] == 2 and u["budgets"]["daily_requests"] == 2
        clock.t += DAY
        assert complete(ai_client)["ok"] is True  # a new UTC day

    def test_a_failed_attempt_still_uses_a_request(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        make(ai_client, "openai", label="A")
        make(ai_client, "groq", label="B")
        ai_client.put("/api/v1/ai/budgets", json={"daily_requests": 3})
        mock.routes["/chat/completions"] = lambda r: (
            (500, {"error": {"message": "boom"}}) if urlsplit(r["url"]).hostname == "api.openai.com" else chat_text("fine")(r)
        )
        out = complete(ai_client)
        assert out["ok"] and [a["ok"] for a in out["attempts"]] == [False, True]
        u = usage(ai_client)
        assert u["used"]["requests"] == 2 and u["failures"] == 1
        failed = next(p for p in u["providers"] if p["label"] == "A")
        assert failed["requests"] == 1 and failed["failures"] == 1

    def test_tokens_use_the_provider_count_and_say_when_estimated(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        make(ai_client)
        mock.routes["/chat/completions"] = lambda r: (
            200,
            {
                "choices": [{"message": {"role": "assistant", "content": "x" * 40}}],
                "usage": {"prompt_tokens": 123, "completion_tokens": 45},
            },
        )
        complete(ai_client, "y" * 4000)
        u = usage(ai_client)
        assert u["used"]["tokens"] == 168 and u["tokens_estimated"] == 0
        mock.routes["/chat/completions"] = chat_text("z" * 80)  # no usage field
        complete(ai_client, "y" * 400)
        u = usage(ai_client)
        assert u["used"]["tokens"] == 168 + 100 + 20  # 400/4 in, 80/4 out
        assert u["tokens_estimated"] == 120

    def test_the_token_budget_checks_the_size_before_sending(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        make(ai_client)
        ai_client.put("/api/v1/ai/budgets", json={"daily_tokens": 1000})
        n = len(mock.calls)
        out = complete(ai_client, "w" * 6000)  # about 1,500 tokens in
        assert out["code"] == "budget_exhausted" and "token budget" in out["error"]
        assert len(mock.calls) == n
        assert complete(ai_client, "short")["ok"] is True

    def test_provider_daily_token_limit(self, ai_client: TestClient, mock: Mock, clock: Clock) -> None:
        make(ai_client, "openai", label="A", tpd=200)
        make(ai_client, "groq", label="B")
        out = complete(ai_client, "q" * 1200)  # about 300 tokens: A is skipped before it is called
        assert out["provider"]["label"] == "B" and "tokens per day" in out["attempts"][0]["error"]

    def test_test_connection_counts_and_respects_the_budget(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["ok"]
        assert (
            usage(ai_client)["used"]["requests"] == 3
        )  # chat, json, tools (the model list is not a model call)
        ai_client.put("/api/v1/ai/budgets", json={"daily_requests": 3})
        n = len(chat_calls(mock))
        t2 = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        chat = next(c for c in t2["checks"] if c["id"] == "chat")
        assert t2["ok"] is False and chat["status"] == "failed" and "Not sent" in chat["detail"]
        assert len(chat_calls(mock)) == n

    def test_settings_are_validated_and_origin_guarded(self, ai_client: TestClient) -> None:
        for bad in (0, -5, 10_000_001, True, 2.5, "7"):
            r = ai_client.post("/api/v1/ai/providers", json={"preset": "openai", "model": "m", "rpm": bad})
            assert r.status_code == 422, bad
            assert ai_client.put("/api/v1/ai/budgets", json={"daily_tokens": bad}).status_code == 422, bad
        assert ai_client.put("/api/v1/ai/budgets", json={"nope": 1}).status_code == 422
        evil = {"origin": "https://evil.example"}
        assert ai_client.put("/api/v1/ai/budgets", json={"daily_tokens": 5}, headers=evil).status_code == 403
        assert ai_client.put("/api/v1/ai/chains/chat", json={"order": []}, headers=evil).status_code == 403
        p = make(ai_client, rpm=5)
        assert p["rpm"] == 5 and p["rpd"] is None
        r = ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"rpm": None, "rpd": 9})
        assert r.status_code == 200 and r.json()["rpm"] is None and r.json()["rpd"] == 9

    def test_changing_a_limit_keeps_the_test_result(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        r = ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"rpm": 3}).json()
        assert r["tested_ok"] is True

    def test_status_says_limits_are_enforced(self, ai_client: TestClient) -> None:
        assert ai_client.get("/api/v1/ai/status").json()["limits_enforced"] is True


# ---- per-task models and chains ----------------------------------------------------------------------------


class TestTasks:
    def test_a_task_can_use_its_own_model(self, ai_client: TestClient, mock: Mock, clock: Clock) -> None:
        p = make(ai_client, model="big", task_models={"chat": "small"})
        assert p["task_models"] == {"chat": "small"}
        complete(ai_client, task="verdict")
        complete(ai_client, task="chat")
        models = [c["json"]["model"] for c in chat_calls(mock)]
        assert models == ["big", "small"]

    def test_unknown_tasks_and_bad_models_are_refused(self, ai_client: TestClient) -> None:
        r = ai_client.post(
            "/api/v1/ai/providers", json={"preset": "openai", "model": "m", "task_models": {"x": "y"}}
        )
        assert r.status_code == 422
        assert complete(ai_client, task="x")["code"] == "bad_task"

    def test_a_task_chain_has_its_own_order(self, ai_client: TestClient, mock: Mock, clock: Clock) -> None:
        a = make(ai_client, "openai", label="A")
        b = make(ai_client, "groq", label="B")
        assert complete(ai_client, task="chat")["provider"]["label"] == "A"
        r = ai_client.put("/api/v1/ai/chains/chat", json={"order": [b["id"]]})
        assert r.status_code == 200 and r.json()["task_chains"] == {
            "verdict": None, "chat": [b["id"]], "post_trade_review": None,
        }
        assert complete(ai_client, task="chat")["provider"]["label"] == "B"
        assert complete(ai_client, task="verdict")["provider"]["label"] == "A"  # the other task is untouched
        ai_client.put("/api/v1/ai/chains/chat", json={"order": None})
        assert complete(ai_client, task="chat")["provider"]["label"] == "A"
        assert a["id"] != b["id"]

    def test_bad_chains_are_refused(self, ai_client: TestClient) -> None:
        a = make(ai_client)
        assert ai_client.put("/api/v1/ai/chains/chat", json={"order": [a["id"], a["id"]]}).status_code == 422
        assert ai_client.put("/api/v1/ai/chains/chat", json={"order": ["nope"]}).status_code == 422
        assert ai_client.put("/api/v1/ai/chains/other", json={"order": []}).status_code == 422

    def test_a_task_chain_can_leave_a_provider_out(self, ai_client: TestClient, clock: Clock) -> None:
        make(ai_client, "openai", label="A")
        ai_client.put("/api/v1/ai/chains/chat", json={"order": []})
        assert complete(ai_client, task="chat")["code"] == "no_provider"
        assert complete(ai_client, task="verdict")["ok"] is True

    def test_tool_calling_only_counts_for_the_model_it_was_tested_on(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        p = make(ai_client, model="m-1")
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        assert ai_client.patch(f"/api/v1/ai/providers/{p['id']}", json={"tool_calling_enabled": True}).json()[
            "tool_calling_eligible"
        ]
        r = ai_client.patch(
            f"/api/v1/ai/providers/{p['id']}", json={"task_models": {"verdict": "m-2"}}
        ).json()
        assert r["tool_calling_eligible"] is False and r["tested_ok"] is False  # the verdict model changed
        ai_client.post(f"/api/v1/ai/providers/{p['id']}/test")
        assert (
            next(c for c in chat_calls(mock)[::-1])["json"]["model"] == "m-2"
        )  # the test used the verdict model
        r2 = ai_client.get("/api/v1/ai/providers").json()["providers"][0]
        assert r2["tested_ok"] is True and r2["last_test"]["model"] == "m-2"
        chat_only = ai_client.patch(
            f"/api/v1/ai/providers/{p['id']}", json={"task_models": {"verdict": "m-2", "chat": "m-3"}}
        ).json()
        assert chat_only["tested_ok"] is True  # a chat model does not invalidate the verdict test


# ---- Test connection: JSON and context ---------------------------------------------------------------------


class TestConnectionChecks:
    def test_json_reply_forms(self) -> None:
        assert _json_reply('{"ok": true, "n": 3}') == (True, "plain")
        assert _json_reply('```json\n{"ok": true, "n": 3}\n```') == (True, "wrapped")
        assert _json_reply('Sure! {"ok": true, "n": 3} Hope that helps.') == (True, "wrapped")
        assert _json_reply('{"ok": false, "n": 3}')[0] is False
        assert _json_reply("ok")[0] is False

    def test_a_model_that_answers_in_prose_fails_only_the_json_check(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        mock.routes["/chat/completions"] = lambda r: (
            chat_text("Certainly, here you go")(r)
            if "Reply with only this JSON" in r["json"]["messages"][-1]["content"]
            else chat_smart()(r)
        )
        p = make(ai_client)
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        st = {c["id"]: c["status"] for c in t["checks"]}
        assert st["json"] == "failed" and st["tools"] == "passed" and t["ok"] and not t["json_check_passed"]

    def test_the_context_check_is_opt_in_and_finds_the_fact(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        p = make(ai_client)
        plain = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert "context" not in [c["id"] for c in plain["checks"]]

        def smart_with_memory(r: dict[str, Any]) -> tuple[int, Any]:
            q = str(r["json"]["messages"][-1]["content"])
            return chat_text("7391-QX")(r) if "access code" in q else chat_smart()(r)

        mock.routes["/chat/completions"] = smart_with_memory
        before = len(chat_calls(mock))
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test", json={"context_tokens": 4000}).json()
        ctx = next(c for c in t["checks"] if c["id"] == "context")
        assert ctx["status"] == "passed" and "4,000" in ctx["detail"]
        sent = chat_calls(mock)[before + 3]["json"]["messages"][-1]["content"]
        assert 12_000 < len(sent) < 22_000 and sent.count("7391-QX") == 1  # about 4,000 tokens, one needle

    def test_the_context_check_fails_when_the_fact_is_lost(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        p = make(ai_client)
        mock.routes["/chat/completions"] = lambda r: (
            chat_text("I cannot tell")(r)
            if "access code" in str(r["json"]["messages"][-1]["content"])
            else chat_smart()(r)
        )
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test", json={"context_tokens": 2000}).json()
        assert next(c for c in t["checks"] if c["id"] == "context")["status"] == "failed"
        assert t["ok"] is True  # the plain chat result is unchanged by it

    def test_context_size_is_bounded(self, ai_client: TestClient) -> None:
        p = make(ai_client)
        for bad in (10, 999, 30_001, 10**7):
            r = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test", json={"context_tokens": bad})
            assert r.status_code == 422, bad

    def test_the_context_check_counts_against_the_budget(
        self, ai_client: TestClient, mock: Mock, clock: Clock
    ) -> None:
        p = make(ai_client)
        ai_client.put("/api/v1/ai/budgets", json={"daily_tokens": 3000})
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test", json={"context_tokens": 6000}).json()
        ctx = next(c for c in t["checks"] if c["id"] == "context")
        assert ctx["status"] == "failed" and "Not sent" in ctx["detail"]


# ---- streaming ---------------------------------------------------------------------------------------------


def sse(*events: Any) -> list[bytes]:
    out = []
    for e in events:
        out.append(f"data: {json.dumps(e)}\n\n".encode() if not isinstance(e, bytes) else e)
    return out


def delta(text: str) -> dict[str, Any]:
    return {"choices": [{"delta": {"content": text}}]}


class FakeStream:
    """A fake streaming provider. ``plans`` are consumed one per call: (status, [chunks]) or an Exception to raise."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.plans: list[Any] = []

    def __call__(
        self, method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
    ) -> AsyncIterator[tuple[str, Any]]:
        self.calls.append({"url": url, "headers": headers, "json": json.loads(body or b"{}")})
        plan = self.plans.pop(0)

        async def gen() -> AsyncIterator[tuple[str, Any]]:
            if isinstance(plan, Exception):
                raise plan
            status, chunks = plan
            yield ("status", status)
            for ch in chunks:
                if isinstance(ch, Exception):
                    raise ch
                yield ("chunk", ch)

        return gen()


@pytest.fixture
def fs() -> FakeStream:
    return FakeStream()


@pytest.fixture
def sclient(settings: Settings, mock: Mock, fs: FakeStream) -> Iterator[TestClient]:
    app = create_app(
        settings,
        providers={"binance": FakeProvider()},
        store=CandleStore(":memory:"),
        ai_transport=mock,
        ai_stream_transport=fs,
    )
    with TestClient(app, headers=AUTH) as c:
        c.app.state.ai.limiter.clock = Clock()  # type: ignore[attr-defined]
        yield c


def events(c: TestClient, text: str = "hi", **kw: Any) -> list[tuple[str, dict[str, Any]]]:
    r = c.post("/api/v1/ai/stream", json={"messages": [{"role": "user", "content": text}], **kw})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/event-stream")
    buf = bytearray(r.content)
    return [(n, json.loads(d)) for n, d in _sse_events(buf)]


class TestStreaming:
    def test_sse_framing(self) -> None:
        buf = bytearray(b'event: a\ndata: {"x":1}\n\ndata: second\r\n\r\ndata: part')
        assert _sse_events(buf) == [("a", '{"x":1}'), ("message", "second")]
        assert bytes(buf) == b"data: part"  # an incomplete event waits for more bytes

    def test_text_arrives_in_pieces_then_done(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient, label="A", task_models={"chat": "chat-model"})
        fs.plans.append((200, sse(delta("Hel"), delta("lo"), delta(" there"), b"data: [DONE]\n\n")))
        ev = events(sclient, "q" * 40)
        names = [n for n, _ in ev]
        assert names == ["meta", "delta", "delta", "delta", "done"]
        assert "".join(d["text"] for n, d in ev if n == "delta") == "Hello there"
        assert ev[0][1]["provider"]["model"] == "chat-model"
        assert fs.calls[0]["json"]["stream"] is True and fs.calls[0]["json"]["model"] == "chat-model"
        done = ev[-1][1]
        assert done["usage"]["estimated"] is True and done["usage"]["in"] == 10 and done["usage"]["out"] == 3
        assert SENTINEL not in json.dumps(ev)

    def test_provider_usage_is_used_when_sent(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient)
        fs.plans.append(
            (200, sse(delta("ok"), {"choices": [], "usage": {"prompt_tokens": 11, "completion_tokens": 7}}))
        )
        ev = events(sclient)
        assert ev[-1][1]["usage"] == {"in": 11, "out": 7}
        u = usage(sclient)
        assert u["used"]["tokens"] == 18 and u["tokens_estimated"] == 0

    def test_failure_before_any_text_falls_to_the_next_provider(
        self, sclient: TestClient, fs: FakeStream
    ) -> None:
        make(sclient, "openai", label="A")
        make(sclient, "groq", label="B")
        fs.plans += [(500, [b'{"error":{"message":"boom"}}']), (200, sse(delta("from B")))]
        ev = events(sclient)
        assert [n for n, _ in ev] == ["meta", "delta", "done"]
        meta = ev[0][1]
        assert meta["provider"]["label"] == "B"
        assert [a["ok"] for a in meta["attempts"]] == [False, True] and "HTTP 500" in meta["attempts"][0][
            "error"
        ]

    def test_a_broken_stream_after_text_does_not_switch_provider(
        self, sclient: TestClient, fs: FakeStream
    ) -> None:
        make(sclient, "openai", label="A")
        make(sclient, "groq", label="B")
        fs.plans += [
            (200, [*sse(delta("part")), ProviderError("connection failed (X)")]),
            (200, sse(delta("never"))),
        ]
        ev = events(sclient)
        assert [n for n, _ in ev] == ["meta", "delta", "error"]
        assert ev[-1][1]["code"] == "stream_broken" and len(fs.calls) == 1

    def test_no_text_is_an_error_and_errors_are_redacted(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient)
        fs.plans.append((401, [f'{{"error":{{"message":"bad key {SENTINEL}"}}}}'.encode()]))
        ev = events(sclient)
        assert ev[0][0] == "error" and ev[0][1]["code"] == "all_failed"
        assert SENTINEL not in json.dumps(ev) and "401" in json.dumps(ev)
        make(sclient, "groq", label="Empty")
        fs.plans += [(401, [b"{}"]), (200, sse({"choices": [{"delta": {}}]}))]
        ev2 = events(sclient)
        assert ev2[-1][0] == "error"

    def test_anthropic_events(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient, "anthropic")
        body = (
            b'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":25}}}\n\n'
            b'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n'
            b'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"!"}}\n\n'
            b'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":2}}\n\n'
            b'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        )
        fs.plans.append((200, [body[:50], body[50:]]))  # split mid-event
        ev = events(sclient)
        assert "".join(d["text"] for n, d in ev if n == "delta") == "Hi!"
        assert ev[-1][1]["usage"] == {"in": 25, "out": 2}
        assert fs.calls[0]["url"].endswith("/v1/messages") and fs.calls[0]["json"]["stream"] is True

    def test_limits_and_budgets_apply_to_streams(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient, "openai", label="A", rpm=1)
        make(sclient, "groq", label="B")
        fs.plans += [(200, sse(delta("1"))), (200, sse(delta("2")))]
        assert events(sclient)[0][1]["provider"]["label"] == "A"
        assert events(sclient)[0][1]["provider"]["label"] == "B"  # A is at its minute limit
        sclient.put("/api/v1/ai/budgets", json={"daily_requests": 2})
        n = len(fs.calls)
        out = events(sclient)
        assert out[0][0] == "error" and out[0][1]["code"] == "budget_exhausted" and len(fs.calls) == n

    def test_validation_and_nothing_configured(self, sclient: TestClient, fs: FakeStream) -> None:
        assert events(sclient)[0][1]["code"] == "no_provider"
        assert events(sclient, task="x")[0][1]["code"] == "bad_task"
        r = sclient.post("/api/v1/ai/stream", json={"messages": []})
        assert r.status_code == 422
        r = sclient.post("/api/v1/ai/stream", json={"messages": [{"role": "user", "content": "x" * 300_001}]})
        assert r.status_code == 413
        r = sclient.post(
            "/api/v1/ai/stream",
            json={"messages": [{"role": "user", "content": "x"}]},
            headers={"origin": "https://evil.example"},
        )
        assert r.status_code == 403
        assert not fs.calls

    def test_the_key_goes_only_in_the_auth_header(self, sclient: TestClient, fs: FakeStream) -> None:
        make(sclient)
        fs.plans.append((200, sse(delta("x"))))
        events(sclient)
        c = fs.calls[0]
        assert c["headers"]["authorization"] == f"Bearer {SENTINEL}" and SENTINEL not in json.dumps(c["json"])


# ---- environment import ------------------------------------------------------------------------------------


class TestEnvImport:
    def test_status_lists_names_never_values(self, ai_client: TestClient) -> None:
        ai_client.app.state.ai.env = {"GROQ_API_KEY": SENTINEL, "OPENAI_API_KEY": "  "}  # type: ignore[attr-defined]
        r = ai_client.get("/api/v1/ai/env")
        by = {k["preset"]: k for k in r.json()["keys"]}
        assert by["groq"]["present"] == "GROQ_API_KEY" and by["openai"]["present"] is None
        assert SENTINEL not in r.text
        assert set(by) == set(ENV_KEYS)

    def test_import_creates_a_provider_without_returning_the_key(
        self, ai_client: TestClient, mock: Mock
    ) -> None:
        ai_client.app.state.ai.env = {"HF_TOKEN": SENTINEL}  # type: ignore[attr-defined]
        r = ai_client.post("/api/v1/ai/env/import", json={"preset": "huggingface", "model": "m-1"})
        assert r.status_code == 201, r.text
        assert SENTINEL not in r.text
        p = r.json()
        assert p["key_set"] is True and p["label"] == "Hugging Face Inference Providers (from HF_TOKEN)"
        assert SENTINEL not in json.dumps(ai_client.get("/api/v1/ai/providers").json())
        t = ai_client.post(f"/api/v1/ai/providers/{p['id']}/test").json()
        assert t["ok"] and mock.calls[-1]["headers"]["authorization"] == f"Bearer {SENTINEL}"
        assert ai_client.get("/api/v1/ai/env").json()["keys"][7]["already_added"] is True

    def test_import_refusals(self, ai_client: TestClient) -> None:
        ai_client.app.state.ai.env = {}  # type: ignore[attr-defined]
        assert ai_client.post("/api/v1/ai/env/import", json={"preset": "groq"}).status_code == 422
        assert ai_client.post("/api/v1/ai/env/import", json={"preset": "ollama"}).status_code == 422
        assert (
            ai_client.post("/api/v1/ai/env/import", json={"preset": "x", "key": "k"}).status_code == 422
        )  # no key field
        ev = {"origin": "https://evil.example"}
        assert ai_client.post("/api/v1/ai/env/import", json={"preset": "groq"}, headers=ev).status_code == 403

    def test_only_listed_variables_are_read(self, ai_client: TestClient) -> None:
        names = {n for v in ENV_KEYS.values() for n in v}
        assert "IA_MASTER_SECRET" not in names and "IA_API_TOKEN" not in names
        assert all(n.endswith(("_API_KEY", "_TOKEN")) for n in names)


# ---- presets and migration ---------------------------------------------------------------------------------


class TestPresetsAndMigration:
    def test_cerebras_and_huggingface(self) -> None:
        c, h = BY_ID["cerebras"], BY_ID["huggingface"]
        assert (
            c.base_url == "https://api.cerebras.ai/v1" and c.models_url == "https://api.cerebras.ai/v1/models"
        )
        assert (
            h.base_url == "https://router.huggingface.co/v1"
            and h.models_url == "https://router.huggingface.co/v1/models"
        )
        assert c.verified and h.verified and c.auth == h.auth == "bearer"

    def test_github_models_is_not_offered(self) -> None:
        assert not [p for p in PRESETS if "github" in p.id or "github" in p.name.lower()]

    def test_every_env_key_names_a_real_preset(self) -> None:
        assert set(ENV_KEYS) <= set(BY_ID)

    def test_old_files_get_the_new_columns(self, tmp_path: Path) -> None:
        p = tmp_path / "ai.sqlite"
        db = sqlite3.connect(p)
        db.execute(
            "CREATE TABLE providers (id TEXT PRIMARY KEY, label TEXT NOT NULL, preset TEXT NOT NULL, base_url TEXT NOT NULL,"
            " fields TEXT NOT NULL DEFAULT '{}', model TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,"
            " tool_calling INTEGER NOT NULL DEFAULT 0, key_enc BLOB, last_test TEXT, position INTEGER NOT NULL,"
            " created_at INTEGER NOT NULL)"
        )
        db.execute(
            "INSERT INTO providers (id,label,preset,base_url,position,created_at) VALUES ('old','Old','openai','https://x',0,1)"
        )
        db.commit()
        db.close()
        st = AiStore(p)
        row = st.get_provider("old")
        assert row is not None and row["rpm"] is None and row["task_models"] == {}
        st.update_provider("old", rpm=5, task_models={"chat": "m"})
        got = st.get_provider("old")
        assert got is not None and got["rpm"] == 5 and got["task_models"] == {"chat": "m"}
