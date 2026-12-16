"""Provider settings, Test connection and the fallback chain.

The key is write-only: it is encrypted on the way in and decrypted only inside a provider call.
Nothing returned from here contains it, not even a hint.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import time
from collections.abc import AsyncIterator, Callable, Mapping
from typing import Any

from .. import wire_json
from .client import (
    ProviderError,
    StreamTransport,
    Transport,
    UnsafeUrl,
    chat,
    chat_stream,
    check_url,
    fill,
    list_models,
    redact,
    valid_field,
)
from .crypto import KeyBox, KeyDecryptError
from .limits import Limiter, LimitError, clean_limit, estimate_tokens
from .presets import BY_ID, ENV_KEYS, Preset
from .store import AiStore

log = logging.getLogger("insightaxis.ai")

PING = [{"role": "user", "content": "Reply with the single word: ok"}]
PING_TOOL = {
    "type": "function",
    "function": {
        "name": "ping_tool",
        "description": "Records that the tool-calling check ran.",
        "parameters": {"type": "object", "properties": {"value": {"type": "string"}}, "required": ["value"]},
    },
}
TOOL_PROMPT = [
    {"role": "user", "content": 'Call the function ping_tool with value "x". Do not answer in text.'}
]
JSON_PROMPT = [
    {
        "role": "user",
        "content": 'Reply with only this JSON object and nothing else: {"ok": true, "n": 3}',
    }
]
#: What a model is used for. A task can have its own model per provider and its own fallback order.
TASKS = ("verdict", "chat", "post_trade_review")
REVIEW_OUTPUT_LIMIT = 2000
CONTEXT_NEEDLE = "7391-QX"
CONTEXT_DEFAULT_TOKENS = 6000
CONTEXT_MAX_TOKENS = 30_000


class ConfigError(ValueError):
    """Bad input to a settings call. The message is safe to return."""


class Blocked(Exception):
    """A call that was not sent because a limit or budget stopped it. ``scope`` is "budget" or "provider"."""

    def __init__(self, reason: str, scope: str) -> None:
        super().__init__(reason)
        self.scope = scope


def _json_reply(text: str) -> tuple[bool, str]:
    """Whether a reply is the JSON object that was asked for, and how it was wrapped."""
    t = text.strip()
    want = {"ok": True, "n": 3}
    try:
        if json.loads(t) == want:
            return True, "plain"
    except ValueError:
        pass
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", t, re.I)
    cand = m.group(1) if m else t[t.find("{") : t.rfind("}") + 1] if "{" in t else ""
    try:
        if json.loads(cand) == want:
            return True, "wrapped"
    except ValueError:
        pass
    return False, ""


def _context_prompt(tokens: int) -> list[dict[str, Any]]:
    """About ``tokens`` tokens of varied filler with one fact in the middle."""
    n = max(1, tokens * 4 // 60)
    lines = [
        f"Note {i}: the harbour log for day {i} records {i * 7 % 13} boats and light wind." for i in range(n)
    ]
    lines.insert(n // 2, f"The access code is {CONTEXT_NEEDLE}.")
    return [
        {
            "role": "user",
            "content": "\n".join(lines) + "\n\nWhat is the access code? Reply with the code only.",
        }
    ]


def _clean_key(key: str) -> str:
    k = key.strip()
    if not k or len(k) > 4096 or any(ord(c) < 33 or ord(c) == 127 for c in k):
        raise ConfigError("the key must be 1 to 4096 visible characters with no spaces")
    return k


class AiService:
    def __init__(
        self,
        store: AiStore,
        keybox: KeyBox,
        transport: Transport,
        *,
        timeout_s: float,
        allow_private: bool,
        master_from: str = "env",
        stream_transport: StreamTransport | None = None,
        env: Mapping[str, str] | None = None,
    ) -> None:
        #: "env" when IA_MASTER_SECRET is set, "generated" when a random one lives in the data directory.
        self.master_from = master_from
        self.store = store
        self.keybox = keybox
        self.transport = transport
        self.timeout_s = timeout_s
        self.allow_private = allow_private
        self.stream_transport = stream_transport
        #: Where "import from environment" looks. Only the names in presets.ENV_KEYS are ever read.
        self.env: Mapping[str, str] = os.environ if env is None else env
        self.limiter = Limiter(store)

    # ---- views ---------------------------------------------------------------------------------

    def public(self, row: dict[str, Any]) -> dict[str, Any]:
        preset = BY_ID.get(row["preset"])
        lt = row["last_test"]
        return {
            "id": row["id"],
            "label": row["label"],
            "preset": row["preset"],
            "base_url": row["base_url"],
            "fields": row["fields"],
            "model": row["model"],
            "enabled": row["enabled"],
            "key_set": row["key_enc"] is not None,
            "tool_calling_enabled": row["tool_calling"],
            "tool_calling_eligible": self._tools_ok(row),
            "rpm": row.get("rpm"),
            "rpd": row.get("rpd"),
            "tpd": row.get("tpd"),
            "task_models": row.get("task_models") or {},
            "last_test": lt,
            "tested_ok": bool(lt and lt.get("ok")),
            "preset_verified": bool(preset and preset.verified),
            "unverified_checks": preset.unverified_checks if preset else [],
            "position": row["position"],
        }

    def providers(self) -> list[dict[str, Any]]:
        return [self.public(r) for r in self.store.list_providers()]

    def status(self) -> dict[str, Any]:
        rows = self.store.list_providers()
        usable = [r for r in rows if self._usable(r)]
        return {
            "master_secret": self.master_from,
            "configured": len(usable),
            "tools_eligible": len([r for r in usable if self._tools_ok(r)]),
            "chain": [{"id": r["id"], "label": r["label"], "model": r["model"]} for r in usable],
            "chains": {
                t: [
                    {"id": r["id"], "label": r["label"], "model": self._model_for(r, t)}
                    for r in self._chain_rows(t)
                ]
                for t in TASKS
            },
            "task_chains": self._saved_chains(),
            "limits_enforced": True,
        }

    # ---- helpers -------------------------------------------------------------------------------

    def _preset(self, preset_id: str) -> Preset:
        p = BY_ID.get(preset_id)
        if p is None:
            raise ConfigError(f"unknown preset {preset_id!r}")
        return p

    def _fields(self, preset: Preset, given: dict[str, str] | None) -> dict[str, str]:
        given = given or {}
        out: dict[str, str] = {}
        for f in preset.fields:
            v = (given.get(f.id) or f.default).strip()
            if f.required and not v:
                raise ConfigError(f"{f.label} is required")
            if v and not valid_field(v):
                raise ConfigError(f"{f.label}: only letters, digits, dot, dash and underscore are allowed")
            out[f.id] = v
        return out

    def _base_url(self, preset: Preset, fields: dict[str, str], given: str | None) -> str:
        url = (given or "").strip()
        if not url:
            if not preset.base_url:
                raise ConfigError("this preset needs a base URL")
            try:
                url = fill(preset.base_url, fields)
            except ProviderError as e:
                raise ConfigError(str(e)) from None
        try:
            check_url(url, allow_private=self.allow_private)
        except UnsafeUrl as e:
            raise ConfigError(f"base URL not allowed: {e}") from None
        return url.rstrip("/")

    def _key(self, row: dict[str, Any]) -> str | None:
        if row["key_enc"] is None:
            return None
        return self.keybox.decrypt(row["id"], row["key_enc"])

    @staticmethod
    def _model_for(row: dict[str, Any], task: str) -> str:
        """The model a task uses on this provider: its own, else the provider's default."""
        return str((row.get("task_models") or {}).get(task) or row["model"] or "")

    def _usable(self, row: dict[str, Any], task: str = "verdict") -> bool:
        p = BY_ID.get(row["preset"])
        if not row["enabled"] or not self._model_for(row, task) or p is None:
            return False
        return not (p.key_required and row["key_enc"] is None)

    def _tools_ok(self, row: dict[str, Any]) -> bool:
        """Tool calling is for the verdict task. It counts only for the model the check passed on."""
        lt = row["last_test"]
        return bool(
            row["tool_calling"]
            and lt
            and lt.get("ok")
            and lt.get("tool_check_passed")
            and lt.get("model") == self._model_for(row, "verdict")
        )

    def _saved_chains(self) -> dict[str, list[str] | None]:
        saved = self.store.get_setting("chains") or {}
        return {t: saved.get(t) for t in TASKS}

    def _chain_rows(self, task: str) -> list[dict[str, Any]]:
        """Usable providers for a task: its own order when one is saved, otherwise the provider order."""
        rows = {r["id"]: r for r in self.store.list_providers()}
        saved = self._saved_chains().get(task)
        if task == "post_trade_review" and saved is None:
            return []
        ordered = [rows[i] for i in saved if i in rows] if saved is not None else list(rows.values())
        return [r for r in ordered if self._usable(r, task)]

    # ---- settings ------------------------------------------------------------------------------

    def create(self, body: dict[str, Any]) -> dict[str, Any]:
        preset = self._preset(str(body.get("preset", "")))
        label = str(body.get("label") or preset.name).strip()[:60]
        if not label:
            raise ConfigError("label is required")
        fields = self._fields(preset, body.get("fields"))
        base_url = self._base_url(preset, fields, body.get("base_url"))
        model = str(body.get("model") or "").strip()
        if len(model) > 200 or any(ord(c) < 32 for c in model):
            raise ConfigError("model name is not valid")
        pid = self.store.new_id()
        key = body.get("key")
        enc = self.keybox.encrypt(pid, _clean_key(key)) if key else None
        extra = self._limits_and_tasks(body)
        try:
            self.store.add_provider(
                pid,
                label=label,
                preset=preset.id,
                base_url=base_url,
                fields=fields,
                model=model,
                enabled=bool(body.get("enabled", True)),
                key_enc=enc,
            )
            if extra:
                self.store.update_provider(pid, **extra)
        except ValueError as e:
            raise ConfigError(str(e)) from None
        log.info("ai provider created", extra={"provider": pid, "preset": preset.id})
        return self.public(self.store.get_provider(pid) or {})

    @staticmethod
    def _limits_and_tasks(body: dict[str, Any]) -> dict[str, Any]:
        """Validated rpm, rpd, tpd and task_models from a request body. Only keys that were sent are returned."""
        out: dict[str, Any] = {}
        try:
            for k in ("rpm", "rpd", "tpd"):
                if k in body:
                    out[k] = clean_limit(
                        body[k],
                        {"rpm": "requests per minute", "rpd": "requests per day", "tpd": "tokens per day"}[k],
                    )
        except LimitError as e:
            raise ConfigError(str(e)) from None
        if "task_models" in body:
            tm = body["task_models"] or {}
            if not isinstance(tm, dict) or set(tm) - set(TASKS):
                raise ConfigError(f"task_models may only name these tasks: {', '.join(TASKS)}")
            clean: dict[str, str] = {}
            for t, m in tm.items():
                m = str(m or "").strip()
                if len(m) > 200 or any(ord(c) < 32 for c in m):
                    raise ConfigError("model name is not valid")
                if m:
                    clean[t] = m
            out["task_models"] = clean
        return out

    def update(self, pid: str, body: dict[str, Any]) -> dict[str, Any] | None:
        row = self.store.get_provider(pid)
        if row is None:
            return None
        preset = self._preset(row["preset"])
        ch: dict[str, Any] = {}
        reset = False
        if "label" in body:
            ch["label"] = str(body["label"]).strip()[:60] or row["label"]
        if "fields" in body:
            ch["fields"] = self._fields(preset, body["fields"])
            reset = reset or ch["fields"] != row["fields"]
        fields = ch.get("fields", row["fields"])
        if "base_url" in body or ("fields" in body and "{" in preset.base_url and not body.get("base_url")):
            ch["base_url"] = self._base_url(preset, fields, body.get("base_url"))
            reset = reset or ch["base_url"] != row["base_url"]
        if "model" in body:
            model = str(body["model"] or "").strip()
            if len(model) > 200 or any(ord(c) < 32 for c in model):
                raise ConfigError("model name is not valid")
            ch["model"] = model
            reset = reset or model != row["model"]
        if body.get("clear_key"):
            ch["key_enc"] = None
            reset = True
        elif body.get("key"):
            ch["key_enc"] = self.keybox.encrypt(pid, _clean_key(str(body["key"])))
            reset = True
        if "enabled" in body:
            ch["enabled"] = bool(body["enabled"])
        extra = self._limits_and_tasks(body)
        ch.update(extra)
        if "task_models" in extra and self._model_for(
            {**row, "task_models": extra["task_models"]}, "verdict"
        ) != self._model_for(row, "verdict"):
            reset = True  # the verdict model changed: the old test says nothing about it
        if reset:
            # A different key, model or address needs a new Test connection before anything is trusted.
            ch["last_test"] = None
            ch["tool_calling"] = False
        if "tool_calling_enabled" in body:
            want = bool(body["tool_calling_enabled"])
            lt = ch.get("last_test", row["last_test"]) if not reset else None
            if want and not (lt and lt.get("ok") and lt.get("tool_check_passed")):
                raise ConfigError(
                    "tool calling can be enabled only after Test connection passed the tool-calling check"
                )
            ch["tool_calling"] = want
        self.store.update_provider(pid, **ch)
        return self.public(self.store.get_provider(pid) or {})

    def delete(self, pid: str) -> bool:
        return self.store.delete_provider(pid)

    def set_chain(self, ids: list[str]) -> None:
        have = {r["id"] for r in self.store.list_providers()}
        if len(set(ids)) != len(ids) or not set(ids) <= have:
            raise ConfigError("the order must list each provider once")
        rest = [r["id"] for r in self.store.list_providers() if r["id"] not in ids]
        self.store.set_order([*ids, *rest])

    # ---- calls ---------------------------------------------------------------------------------

    async def models(self, pid: str) -> list[str]:
        row = self.store.get_provider(pid)
        if row is None:
            raise ConfigError("unknown provider")
        preset = self._preset(row["preset"])
        key = self._decrypt_or_none(row)
        try:
            return await list_models(self.transport, preset, row, key, self.timeout_s)
        except (ProviderError, UnsafeUrl) as e:
            raise ProviderError(redact(str(e), [key] if key else [])) from None

    def _decrypt_or_none(self, row: dict[str, Any]) -> str | None:
        try:
            return self._key(row)
        except KeyDecryptError:
            raise ProviderError("the saved key cannot be decrypted; enter it again") from None

    async def _llm(
        self,
        row: dict[str, Any],
        key: str | None,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None,
        *,
        review: bool = False,
    ) -> dict[str, Any]:
        """One model call through the limits. Raises Blocked, without sending anything, when a limit or budget stops it.

        The request is counted before it is sent. Tokens are the provider's own counts when it sent them, otherwise
        an estimate (4 characters per token).
        """
        est = (len(wire_json.dumps(messages)) + 128 + REVIEW_OUTPUT_LIMIT if review else estimate_tokens(messages, tools))
        why = self.limiter.global_block(est)
        if why:
            raise Blocked(why, "budget")
        why = self.limiter.provider_block(row, est)
        if why:
            raise Blocked(why, "provider")
        day = self.limiter.day()
        if review:
            budgets = self.limiter.budgets()
            if not self.store.reserve_review(
                day, row["id"], est, global_limits=(budgets["daily_requests"], budgets["daily_tokens"]),
                provider_limits=(row.get("rpd"), row.get("tpd")),
            ):
                raise Blocked("The post-trade review token budget is exhausted.", "budget")
            self.limiter.note_request(row["id"])
        else:
            self.limiter.reserve(row["id"])
        try:
            msg = await chat(
                self.transport, BY_ID[row["preset"]], row, key, model, messages, tools, self.timeout_s,
                output_limit=REVIEW_OUTPUT_LIMIT if review else None,
            )
        except (ProviderError, UnsafeUrl):
            if review:
                self.store.settle_review(day, row["id"], est, None, failed=True)
            else:
                self.limiter.record(row["id"], tokens_in=0, tokens_out=0, estimated=False, failed=True)
            raise
        usage = msg.pop("usage", None)
        if review:
            self.store.settle_review(day, row["id"], est, usage)
        elif usage:
            self.limiter.record(row["id"], tokens_in=usage["in"], tokens_out=usage["out"], estimated=False)
        else:
            out_chars = len(str(msg.get("content") or "")) + len(str(msg.get("tool_calls") or ""))
            self.limiter.record(
                row["id"], tokens_in=est, tokens_out=max(1, math.ceil(out_chars / 4)), estimated=True
            )
        return msg

    async def test(self, pid: str, *, context_tokens: int | None = None) -> dict[str, Any] | None:
        """Checks with the user's own key, each counted against the limits and budgets: model list, a plain completion,
        a JSON answer, a tool call and, only when asked for, a long-context question.

        ``ok`` means the plain completion worked. ``tool_check_passed`` means the model returned a tool call.
        ``json_check_passed`` means it returned the JSON object asked for. The model tested is the one the verdict
        task uses. Nothing is marked as working before this has run against the real provider.
        """
        row = self.store.get_provider(pid)
        if row is None:
            return None
        if context_tokens is not None and not 1000 <= context_tokens <= CONTEXT_MAX_TOKENS:
            raise ConfigError(f"context_tokens must be from 1,000 to {CONTEXT_MAX_TOKENS:,}")
        preset = self._preset(row["preset"])
        model = self._model_for(row, "verdict")
        checks: list[dict[str, Any]] = []

        def add(cid: str, status: str, detail: str, ms: int | None = None) -> None:
            checks.append({"id": cid, "status": status, "detail": detail, "ms": ms})

        try:
            key = self._decrypt_or_none(row)
        except ProviderError as e:
            return self._store_test(
                pid,
                row,
                [{"id": "key", "status": "failed", "detail": str(e), "ms": None}],
                False,
                False,
                False,
            )
        secrets = [key] if key else []
        if preset.key_required and key is None:
            add("models", "skipped", "No key saved.")
            add("chat", "failed", "No key saved.")
            add("json", "skipped", "Chat did not work.")
            add("tools", "skipped", "Chat did not work.")
            return self._store_test(pid, row, checks, False, False, False)

        t = time.perf_counter()
        try:
            names = await list_models(self.transport, preset, row, key, self.timeout_s)
            note = f"{len(names)} models listed"
            if model and names and model not in names:
                note += f"; {model} is not in the list"
            add("models", "passed", note, _ms(t))
        except (ProviderError, UnsafeUrl) as e:
            msg = redact(str(e), secrets)
            add("models", "skipped" if "no verified model-list" in msg else "failed", msg, _ms(t))

        if not model:
            add("chat", "failed", "Choose a model first.")
            add("json", "skipped", "Chat did not work.")
            add("tools", "skipped", "Chat did not work.")
            return self._store_test(pid, row, checks, False, False, False)

        async def step(
            cid: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None
        ) -> tuple[dict[str, Any] | None, int]:
            t0 = time.perf_counter()
            try:
                return await self._llm(row, key, model, messages, tools), _ms(t0)
            except Blocked as b:
                add(cid, "failed", f"Not sent: {b}.")
            except (ProviderError, UnsafeUrl) as e:
                add(cid, "failed", redact(str(e), secrets), _ms(t0))
            return None, 0

        chat_ok = False
        msg, ms = await step("chat", PING)
        if msg is not None:
            chat_ok = bool(msg.get("content"))
            add(
                "chat",
                "passed" if chat_ok else "failed",
                "The model answered." if chat_ok else "The answer was empty.",
                ms,
            )

        json_ok = False
        tools_ok = False
        if not chat_ok:
            add("json", "skipped", "Chat did not work.")
            add("tools", "skipped", "Chat did not work.")
        else:
            msg, ms = await step("json", JSON_PROMPT)
            if msg is not None:
                json_ok, how = _json_reply(str(msg.get("content") or ""))
                add(
                    "json",
                    "passed" if json_ok else "failed",
                    (
                        "The model returned the JSON object."
                        if how == "plain"
                        else "The model wrapped the JSON in a code fence or extra text; the verdict parser accepts that."
                    )
                    if json_ok
                    else "The reply was not the JSON object that was asked for. Verdicts need JSON, so expect the validator to reject some answers.",
                    ms,
                )
            msg, ms = await step("tools", TOOL_PROMPT, [PING_TOOL])
            if msg is not None:
                calls = msg.get("tool_calls") or []
                tools_ok = any(c["function"]["name"] == "ping_tool" for c in calls)
                add(
                    "tools",
                    "passed" if tools_ok else "failed",
                    "The model called the tool."
                    if tools_ok
                    else "The model answered in text instead of calling the tool.",
                    ms,
                )
            if context_tokens is not None:
                msg, ms = await step("context", _context_prompt(context_tokens))
                if msg is not None:
                    found = CONTEXT_NEEDLE in str(msg.get("content") or "")
                    add(
                        "context",
                        "passed" if found else "failed",
                        f"The model found a fact placed in the middle of about {context_tokens:,} tokens of text."
                        if found
                        else f"The model did not find a fact placed in the middle of about {context_tokens:,} tokens of text.",
                        ms,
                    )
        return self._store_test(pid, row, checks, chat_ok, tools_ok, json_ok, model)

    def _store_test(
        self,
        pid: str,
        row: dict[str, Any],
        checks: list[dict[str, Any]],
        ok: bool,
        tools_ok: bool,
        json_ok: bool,
        model: str | None = None,
    ) -> dict[str, Any]:
        result = {
            "at": int(time.time() * 1000),
            "ok": ok,
            "tool_check_passed": tools_ok,
            "json_check_passed": json_ok,
            "model": model if model is not None else self._model_for(row, "verdict"),
            "checks": checks,
        }
        ch: dict[str, Any] = {"last_test": result}
        if not tools_ok and row["tool_calling"]:
            ch["tool_calling"] = False
        self.store.update_provider(pid, **ch)
        log.info("ai test", extra={"provider": pid, "ok": ok, "tools": tools_ok})
        return result

    # ---- task chains ---------------------------------------------------------------------------

    def set_task_chain(self, task: str, ids: list[str] | None) -> None:
        """Gives a task its own provider order, or (None) returns it to the provider order."""
        if task not in TASKS:
            raise ConfigError(f"unknown task {task!r}")
        saved = self.store.get_setting("chains") or {}
        if ids is None:
            saved.pop(task, None)
        else:
            have = {r["id"] for r in self.store.list_providers()}
            if len(set(ids)) != len(ids) or not set(ids) <= have:
                raise ConfigError("the order must list each provider once")
            saved[task] = ids
        self.store.set_setting("chains", saved)

    # ---- completions ---------------------------------------------------------------------------

    async def complete(
        self, messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None, task: str = "verdict", *,
        review: Callable[[str], dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Tries the task's providers in order. With ``tools``, only providers whose tool calling is on and passed.

        A provider at its rate limit is skipped (recorded in ``attempts``). When a global budget is used up nothing is
        sent at all (code ``budget_exhausted``).
        """
        if task not in TASKS or (review is not None) != (task == "post_trade_review") or (review and tools):
            return {"ok": False, "code": "bad_task", "error": f"unknown task {task!r}", "attempts": []}
        rows = self._chain_rows(task)
        attempts: list[dict[str, Any]] = []
        if not rows:
            return {
                "ok": False,
                "code": "no_provider",
                "error": "No AI provider is configured and enabled.",
                "attempts": attempts,
            }
        if tools:
            rows = [r for r in rows if self._tools_ok(r)]
            if not rows:
                return {
                    "ok": False,
                    "code": "tools_not_allowed",
                    "attempts": attempts,
                    "error": "No provider has tool calling enabled and a passed tool-calling check.",
                }
        for row in rows:
            model = self._model_for(row, task)
            t = time.perf_counter()
            att: dict[str, Any] = {"provider": row["label"], "model": model, "ok": False}
            key: str | None = None
            try:
                key = self._key(row)
                msg = await self._llm(row, key, model, messages, tools, review=review is not None)
                validated = {}
                if review:
                    content = msg.get("content")
                    try:
                        validated["validated_review"] = review(content if isinstance(content, str) else "")
                    except ValueError:
                        raise ProviderError("The review failed evidence validation.") from None
                att.update(ok=True, ms=_ms(t))
                attempts.append(att)
                return {
                    "ok": True,
                    "message": msg,
                    "attempts": attempts,
                    "provider": {
                        "id": row["id"],
                        "label": row["label"],
                        "preset": row["preset"],
                        "model": model,
                    },
                    **validated,
                }
            except Blocked as b:
                att.update(skipped=True, error=str(b))
                attempts.append(att)
                if b.scope == "budget":
                    return {"ok": False, "code": "budget_exhausted", "error": str(b), "attempts": attempts}
                continue
            except KeyDecryptError:
                att.update(error="the saved key cannot be decrypted", ms=_ms(t))
            except (ProviderError, UnsafeUrl) as e:
                att.update(error=redact(str(e), [key] if key else [])[:300], ms=_ms(t))
            attempts.append(att)
            log.warning("ai provider failed", extra={"provider": row["id"], "error": att["error"]})
        if all(a.get("skipped") for a in attempts):
            return {
                "ok": False,
                "code": "rate_limited",
                "error": "Every provider in the chain is at a rate limit.",
                "attempts": attempts,
            }
        return {
            "ok": False,
            "code": "all_failed",
            "error": "Every provider in the chain failed.",
            "attempts": attempts,
        }

    async def stream(
        self, messages: list[dict[str, Any]], task: str = "chat"
    ) -> AsyncIterator[dict[str, Any]]:
        """Streams a completion as events: ``meta`` (which provider and model, after the first text arrived),
        ``delta`` (text), then ``done`` (usage) or ``error``. A provider is replaced by the next one only before any
        text has been sent to the caller; after that an error ends the stream."""
        attempts: list[dict[str, Any]] = []

        def fail(code: str, error: str) -> dict[str, Any]:
            return {"event": "error", "code": code, "error": error, "attempts": attempts}

        if task not in TASKS or task == "post_trade_review":
            yield fail("bad_task", f"unknown task {task!r}")
            return
        if self.stream_transport is None:
            yield fail("no_stream", "streaming is not available on this server")
            return
        rows = self._chain_rows(task)
        if not rows:
            yield fail("no_provider", "No AI provider is configured and enabled.")
            return
        est = estimate_tokens(messages)
        for row in rows:
            model = self._model_for(row, task)
            att: dict[str, Any] = {"provider": row["label"], "model": model, "ok": False}
            key: str | None = None
            why = self.limiter.global_block(est)
            if why:
                att.update(skipped=True, error=why)
                attempts.append(att)
                yield fail("budget_exhausted", why)
                return
            why = self.limiter.provider_block(row, est)
            if why:
                att.update(skipped=True, error=why)
                attempts.append(att)
                continue
            self.limiter.reserve(row["id"])
            t = time.perf_counter()
            sent = 0
            usage: dict[str, int] | None = None
            try:
                key = self._key(row)
                async for kind, val in chat_stream(
                    self.stream_transport, BY_ID[row["preset"]], row, key, model, messages, self.timeout_s
                ):
                    if kind == "delta":
                        if sent == 0:
                            att.update(ok=True)
                            attempts.append(att)
                            yield {
                                "event": "meta",
                                "provider": {"id": row["id"], "label": row["label"], "model": model},
                                "attempts": attempts,
                            }
                        sent += len(val)
                        yield {"event": "delta", "text": val}
                    elif kind == "usage":
                        usage = val
            except KeyDecryptError:
                att.update(error="the saved key cannot be decrypted", ms=_ms(t))
            except (ProviderError, UnsafeUrl) as e:
                att.update(error=redact(str(e), [key] if key else [])[:300], ms=_ms(t))
            else:
                if usage:
                    self.limiter.record(
                        row["id"], tokens_in=usage["in"], tokens_out=usage["out"], estimated=False
                    )
                else:
                    self.limiter.record(
                        row["id"], tokens_in=est, tokens_out=max(1, math.ceil(sent / 4)), estimated=True
                    )
                yield {
                    "event": "done",
                    "usage": usage or {"in": est, "out": max(1, math.ceil(sent / 4)), "estimated": True},
                    "ms": _ms(t),
                }
                return
            # Failed. Count it; fall through to the next provider only if nothing was sent yet.
            self.limiter.record(
                row["id"], tokens_in=0, tokens_out=max(0, math.ceil(sent / 4)), estimated=True, failed=True
            )
            log.warning("ai stream failed", extra={"provider": row["id"], "error": att.get("error")})
            if sent:
                yield fail("stream_broken", f"The answer stopped part-way: {att.get('error')}")
                return
            attempts.append(att)
        if attempts and all(a.get("skipped") for a in attempts):
            yield fail("rate_limited", "Every provider in the chain is at a rate limit.")
        else:
            yield fail("all_failed", "Every provider in the chain failed.")

    # ---- environment import --------------------------------------------------------------------

    def env_status(self) -> list[dict[str, Any]]:
        """Which standard key variables are set in the API's environment. Names only, never values."""
        have = {r["preset"] for r in self.store.list_providers()}
        out: list[dict[str, Any]] = []
        for pid, names in ENV_KEYS.items():
            set_names = [n for n in names if (self.env.get(n) or "").strip()]
            out.append(
                {
                    "preset": pid,
                    "name": BY_ID[pid].name,
                    "variables": list(names),
                    "present": set_names[0] if set_names else None,
                    "already_added": pid in have,
                }
            )
        return out

    def import_env(self, preset_id: str, body: dict[str, Any]) -> dict[str, Any]:
        """Creates a provider whose key is read from the API's environment. The key goes from the environment into
        the encrypted store inside this process; it is never returned."""
        if preset_id not in ENV_KEYS:
            raise ConfigError("this preset has no standard key variable")
        names = ENV_KEYS[preset_id]
        var = next((n for n in names if (self.env.get(n) or "").strip()), None)
        if var is None:
            raise ConfigError(f"none of {', '.join(names)} is set in the API's environment")
        preset = BY_ID[preset_id]
        return self.create(
            {
                "preset": preset_id,
                "label": f"{preset.name} (from {var})"[:60],
                "model": body.get("model", ""),
                "fields": body.get("fields") or {},
                "key": (self.env.get(var) or "").strip(),
                "enabled": True,
            }
        )


def _ms(t0: float) -> int:
    return round((time.perf_counter() - t0) * 1000)
