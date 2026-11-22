"""Provider settings, Test connection and the fallback chain.

The key is write-only: it is encrypted on the way in and decrypted only inside a provider call.
Nothing returned from here contains it, not even a hint.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from .client import (
    ProviderError,
    Transport,
    UnsafeUrl,
    chat,
    check_url,
    fill,
    list_models,
    redact,
    valid_field,
)
from .crypto import KeyBox, KeyDecryptError
from .presets import BY_ID, Preset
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


class ConfigError(ValueError):
    """Bad input to a settings call. The message is safe to return."""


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
    ) -> None:
        #: "env" when IA_MASTER_SECRET is set, "generated" when a random one lives in the data directory.
        self.master_from = master_from
        self.store = store
        self.keybox = keybox
        self.transport = transport
        self.timeout_s = timeout_s
        self.allow_private = allow_private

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

    def _usable(self, row: dict[str, Any]) -> bool:
        p = BY_ID.get(row["preset"])
        if not row["enabled"] or not row["model"] or p is None:
            return False
        return not (p.key_required and row["key_enc"] is None)

    def _tools_ok(self, row: dict[str, Any]) -> bool:
        lt = row["last_test"]
        return bool(row["tool_calling"] and lt and lt.get("ok") and lt.get("tool_check_passed"))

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
        except ValueError as e:
            raise ConfigError(str(e)) from None
        log.info("ai provider created", extra={"provider": pid, "preset": preset.id})
        return self.public(self.store.get_provider(pid) or {})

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

    async def test(self, pid: str) -> dict[str, Any] | None:
        """Three checks with the user's own key: model list, a plain completion, and a tool call.

        ``ok`` means the plain completion worked. ``tool_check_passed`` means the model returned a tool call.
        Nothing is marked as working before this has run against the real provider.
        """
        row = self.store.get_provider(pid)
        if row is None:
            return None
        preset = self._preset(row["preset"])
        checks: list[dict[str, Any]] = []

        def add(cid: str, status: str, detail: str, ms: int | None = None) -> None:
            checks.append({"id": cid, "status": status, "detail": detail, "ms": ms})

        try:
            key = self._decrypt_or_none(row)
        except ProviderError as e:
            return self._store_test(
                pid, row, [{"id": "key", "status": "failed", "detail": str(e), "ms": None}], False, False
            )
        secrets = [key] if key else []
        if preset.key_required and key is None:
            add("models", "skipped", "No key saved.")
            add("chat", "failed", "No key saved.")
            add("tools", "skipped", "Chat did not work.")
            return self._store_test(pid, row, checks, False, False)

        t = time.perf_counter()
        try:
            names = await list_models(self.transport, preset, row, key, self.timeout_s)
            note = f"{len(names)} models listed"
            if row["model"] and names and row["model"] not in names:
                note += f"; {row['model']} is not in the list"
            add("models", "passed", note, _ms(t))
        except (ProviderError, UnsafeUrl) as e:
            msg = redact(str(e), secrets)
            add("models", "skipped" if "no verified model-list" in msg else "failed", msg, _ms(t))

        if not row["model"]:
            add("chat", "failed", "Choose a model first.")
            add("tools", "skipped", "Chat did not work.")
            return self._store_test(pid, row, checks, False, False)

        chat_ok = False
        t = time.perf_counter()
        try:
            msg = await chat(self.transport, preset, row, key, row["model"], PING, None, self.timeout_s)
            chat_ok = bool(msg.get("content"))
            add(
                "chat",
                "passed" if chat_ok else "failed",
                "The model answered." if chat_ok else "The answer was empty.",
                _ms(t),
            )
        except (ProviderError, UnsafeUrl) as e:
            add("chat", "failed", redact(str(e), secrets), _ms(t))

        tools_ok = False
        if not chat_ok:
            add("tools", "skipped", "Chat did not work.")
        else:
            t = time.perf_counter()
            try:
                msg = await chat(
                    self.transport, preset, row, key, row["model"], TOOL_PROMPT, [PING_TOOL], self.timeout_s
                )
                calls = msg.get("tool_calls") or []
                tools_ok = any(c["function"]["name"] == "ping_tool" for c in calls)
                add(
                    "tools",
                    "passed" if tools_ok else "failed",
                    "The model called the tool."
                    if tools_ok
                    else "The model answered in text instead of calling the tool.",
                    _ms(t),
                )
            except (ProviderError, UnsafeUrl) as e:
                add("tools", "failed", redact(str(e), secrets), _ms(t))
        return self._store_test(pid, row, checks, chat_ok, tools_ok)

    def _store_test(
        self, pid: str, row: dict[str, Any], checks: list[dict[str, Any]], ok: bool, tools_ok: bool
    ) -> dict[str, Any]:
        result = {
            "at": int(time.time() * 1000),
            "ok": ok,
            "tool_check_passed": tools_ok,
            "model": row["model"],
            "checks": checks,
        }
        ch: dict[str, Any] = {"last_test": result}
        if not tools_ok and row["tool_calling"]:
            ch["tool_calling"] = False
        self.store.update_provider(pid, **ch)
        log.info("ai test", extra={"provider": pid, "ok": ok, "tools": tools_ok})
        return result

    async def complete(
        self, messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        """Tries the enabled providers in order. With ``tools``, only providers whose tool calling is on and passed."""
        rows = [r for r in self.store.list_providers() if self._usable(r)]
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
            preset = BY_ID[row["preset"]]
            t = time.perf_counter()
            att: dict[str, Any] = {"provider": row["label"], "model": row["model"], "ok": False}
            key: str | None = None
            try:
                key = self._key(row)
                msg = await chat(
                    self.transport, preset, row, key, row["model"], messages, tools, self.timeout_s
                )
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
                        "model": row["model"],
                    },
                }
            except KeyDecryptError:
                att.update(error="the saved key cannot be decrypted", ms=_ms(t))
            except (ProviderError, UnsafeUrl) as e:
                att.update(error=redact(str(e), [key] if key else [])[:300], ms=_ms(t))
            attempts.append(att)
            log.warning("ai provider failed", extra={"provider": row["id"], "error": att["error"]})
        return {
            "ok": False,
            "code": "all_failed",
            "error": "Every provider in the chain failed.",
            "attempts": attempts,
        }


def _ms(t0: float) -> int:
    return round((time.perf_counter() - t0) * 1000)
