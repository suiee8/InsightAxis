"""Outbound calls to model providers: URL safety, request building, response parsing, secret redaction.

The only place that sees a decrypted API key is ``build_headers``. Errors raised from here have already been
scrubbed of the key and of anything shaped like a credential, so callers may log or return them.
"""

from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlsplit

from .. import wire_json
from ..outbound import EGRESS, PublicResolver, ai_destination
from .presets import Preset

MAX_RESPONSE_BYTES = 2_000_000
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "host.docker.internal"})
BLOCKED_HOSTS = frozenset({"metadata.google.internal", "metadata", "instance-data"})
FIELD_VALUE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
ANTHROPIC_MAX_TOKENS = 2048


class UnsafeUrl(ValueError):
    pass


class ProviderError(Exception):
    """A failed provider call. The message is safe to log and to return to the browser."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


@dataclass
class HttpResult:
    status: int
    body: bytes


#: (method, url, headers, body, timeout seconds) -> result. Tests replace it; production uses aiohttp.
Transport = Callable[[str, str, dict[str, str], bytes | None, float], Awaitable[HttpResult]]

#: Streaming: an async generator that first yields ("status", code) and then ("chunk", bytes) until the body ends.
StreamTransport = Callable[[str, str, dict[str, str], bytes | None, float], AsyncIterator[tuple[str, Any]]]
MAX_STREAM_BYTES = 400_000

_CRED_PATTERNS = (
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]{6,}"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{6,}"),
    re.compile(r"(?i)(api[-_ ]?key|authorization|x-api-key|token|secret)(\"?\s*[:=]\s*\"?)[^\s\",}]{4,}"),
)


def redact(text: str, secrets: list[str] | tuple[str, ...] = ()) -> str:
    """Removes the given secrets and anything shaped like a credential."""
    for s in secrets:
        if s and len(s) >= 4:
            text = text.replace(s, "[redacted]")
    for pat in _CRED_PATTERNS:
        text = pat.sub(
            lambda m: (
                f"{m.group(1)}{m.group(2)}[redacted]" if m.lastindex and m.lastindex >= 2 else "[redacted]"
            ),
            text,
        )
    return text


# ---- URL safety -------------------------------------------------------------------------------------


def _ip(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return None


def _ip_problem(
    ip: ipaddress.IPv4Address | ipaddress.IPv6Address, host_is_loopback_name: bool, allow_private: bool
) -> str | None:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip.is_loopback:
        return None
    if ip.is_link_local or ip.is_unspecified or ip.is_multicast or ip.is_reserved:
        return "link-local, unspecified and reserved addresses are always blocked"
    if host_is_loopback_name:
        return None
    if ip.is_private and not allow_private:
        return "private network addresses are blocked (set IA_AI_ALLOW_PRIVATE_URLS=true to allow them)"
    return None


def check_url(url: str, *, allow_private: bool) -> None:
    """Rejects URLs a provider call must not use. Raises UnsafeUrl with a reason."""
    try:
        u = urlsplit(url)
        host = (u.hostname or "").lower()
        u.port  # noqa: B018 (raises ValueError on a bad port)
    except ValueError as e:
        raise UnsafeUrl("the URL cannot be parsed") from e
    if u.scheme not in ("http", "https"):
        raise UnsafeUrl("the URL must start with https:// (or http:// for a local server)")
    if not host:
        raise UnsafeUrl("the URL has no host")
    if u.username or u.password:
        raise UnsafeUrl("credentials in the URL are not allowed; use the key field")
    if host in BLOCKED_HOSTS:
        raise UnsafeUrl("cloud metadata hosts are blocked")
    loopback_name = host in LOOPBACK_HOSTS
    if u.scheme == "http" and not (loopback_name or allow_private):
        raise UnsafeUrl(
            "plain http is only allowed for localhost and host.docker.internal; the key would travel unencrypted"
        )
    ip = _ip(host)
    if ip is not None:
        problem = _ip_problem(ip, loopback_name, allow_private)
        if problem:
            raise UnsafeUrl(problem)


async def check_resolved(host: str, port: int, *, allow_private: bool) -> None:
    """After DNS: a public-looking name must not point at a link-local or private address."""
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as e:
        raise ProviderError(f"cannot resolve {host}") from e
    for info in infos:
        ip = _ip(str(info[4][0]))
        if ip is None:
            continue
        problem = _ip_problem(ip, host.lower() in LOOPBACK_HOSTS, allow_private)
        if problem:
            raise UnsafeUrl(f"{host} resolves to an address that is not allowed: {problem}")


def aiohttp_transport(*, allow_private: bool, destination: Callable[[str],bool]=ai_destination) -> Transport:
    """The real transport. No redirects (a redirect could carry the key to another host), bounded response size."""
    import aiohttp  # imported late so tests that inject a transport do not need a session

    async def send(
        method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
    ) -> HttpResult:
        if not destination(url):
            raise UnsafeUrl("Destination is not approved")
        check_url(url, allow_private=False)
        u = urlsplit(url)
        if not EGRESS:
            await check_resolved(
                u.hostname or "", u.port or (443 if u.scheme == "https" else 80), allow_private=allow_private
            )
        try:
            async with (
                aiohttp.ClientSession(
                    proxy=EGRESS,
                    connector=aiohttp.TCPConnector(resolver=PublicResolver()),
                    timeout=aiohttp.ClientTimeout(total=timeout), auto_decompress=True
                ) as s,
                s.request(method, url, headers=headers, data=body, allow_redirects=False) as r,
            ):
                data = await r.content.read(MAX_RESPONSE_BYTES + 1)
                if len(data) > MAX_RESPONSE_BYTES:
                    raise ProviderError("the response was larger than 2 MB")
                return HttpResult(r.status, data)
        except TimeoutError as e:
            raise ProviderError(f"timed out after {timeout:.0f} s") from e
        except aiohttp.ClientError as e:
            raise ProviderError(f"connection failed ({type(e).__name__})") from e

    return send


# ---- request building -------------------------------------------------------------------------------


def valid_field(value: str) -> bool:
    return bool(FIELD_VALUE.match(value))


def fill(template: str, fields: dict[str, str]) -> str:
    """Fills {id} placeholders with URL-quoted field values. Unknown placeholders are an error."""

    def sub(m: re.Match[str]) -> str:
        k = m.group(1)
        if k not in fields or not valid_field(fields[k]):
            raise ProviderError(f"the field {k} is missing or has characters that are not allowed")
        return quote(fields[k], safe="")

    return re.sub(r"\{([a-z_]+)\}", sub, template)


def join(base: str, path: str) -> str:
    return base.rstrip("/") + "/" + path.lstrip("/")


def models_url(preset: Preset, row: dict[str, Any]) -> str | None:
    if preset.models_url is None:
        return None
    if preset.id == "cloudflare":
        return fill(preset.models_url, row["fields"])
    if preset.protocol == "anthropic":
        return join(row["base_url"], "/v1/models")
    return join(row["base_url"], "/models")


def chat_url(preset: Preset, row: dict[str, Any]) -> str:
    return join(row["base_url"], "/v1/messages" if preset.protocol == "anthropic" else "/chat/completions")


def build_headers(preset: Preset, row: dict[str, Any], key: str | None) -> dict[str, str]:
    h = {"content-type": "application/json", "accept": "application/json", "user-agent": "InsightAxis"}
    if key and preset.auth == "bearer":
        h["authorization"] = f"Bearer {key}"
    elif key and preset.auth == "api-key":
        h["api-key"] = key
    for name, tpl in preset.headers.items():
        h[name] = fill(tpl, row["fields"])
    return h


def _error_text(res: HttpResult, secrets: list[str]) -> str:
    msg = ""
    try:
        j = wire_json.loads(res.body)
        e = j.get("error") if isinstance(j, dict) else None
        if isinstance(e, dict):
            msg = str(e.get("message") or "")
        elif isinstance(e, str):
            msg = e
        elif isinstance(j, dict):
            msg = str(j.get("message") or j.get("detail") or "")
    except wire_json.JSONDecodeError:
        msg = res.body[:300].decode("utf-8", "replace")
    return redact(f"HTTP {res.status}" + (f": {msg[:200]}" if msg else ""), secrets)


# ---- calls ------------------------------------------------------------------------------------------


async def _call(
    transport: Transport,
    method: str,
    url: str,
    headers: dict[str, str],
    body: dict[str, Any] | None,
    timeout: float,
    key: str | None,
) -> Any:
    secrets = [key] if key else []
    try:
        res = await transport(method, url, headers, wire_json.dumps(body) if body is not None else None, timeout)
    except (ProviderError, UnsafeUrl):
        raise
    except Exception as e:
        raise ProviderError(redact(f"request failed ({type(e).__name__})", secrets)) from None
    if not 200 <= res.status < 300:
        raise ProviderError(_error_text(res, secrets), res.status)
    try:
        return wire_json.loads(res.body)
    except wire_json.JSONDecodeError:
        raise ProviderError("the provider did not return JSON", res.status) from None


async def list_models(
    transport: Transport, preset: Preset, row: dict[str, Any], key: str | None, timeout: float
) -> list[str]:
    url = models_url(preset, row)
    if url is None:
        raise ProviderError("this preset has no verified model-list endpoint; type the model name")
    j = await _call(transport, "GET", url, build_headers(preset, row, key), None, timeout, key)
    out: list[str] = []
    if preset.models_parser == "cloudflare":
        items = j.get("result") if isinstance(j, dict) else None
        out = [str(x.get("name")) for x in items or [] if isinstance(x, dict) and x.get("name")]
    else:
        items = j.get("data") if isinstance(j, dict) else j
        for x in items or []:
            if isinstance(x, dict) and x.get("id"):
                out.append(str(x["id"]))
    return sorted(set(out))[:2000]


def _text(content: Any) -> str | None:
    if content is None or isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(str(p.get("text", "")) for p in content if isinstance(p, dict)) or None
    return None


def _to_anthropic(messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None) -> dict[str, Any]:
    system = "\n\n".join(str(m.get("content") or "") for m in messages if m.get("role") == "system")
    out: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "system":
            continue
        if role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": m.get("tool_call_id", ""),
                "content": str(m.get("content") or ""),
            }
            if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
        elif role == "assistant" and m.get("tool_calls"):
            blocks: list[dict[str, Any]] = []
            if m.get("content"):
                blocks.append({"type": "text", "text": m["content"]})
            for c in m["tool_calls"]:
                try:
                    args = wire_json.loads(c["function"].get("arguments") or "{}")
                except wire_json.JSONDecodeError:
                    args = {}
                blocks.append(
                    {"type": "tool_use", "id": c["id"], "name": c["function"]["name"], "input": args}
                )
            out.append({"role": "assistant", "content": blocks})
        else:
            out.append(
                {
                    "role": "assistant" if role == "assistant" else "user",
                    "content": str(m.get("content") or ""),
                }
            )
    body: dict[str, Any] = {"max_tokens": ANTHROPIC_MAX_TOKENS, "messages": out}
    if system:
        body["system"] = system
    if tools:
        body["tools"] = [
            {
                "name": t["function"]["name"],
                "description": t["function"].get("description", ""),
                "input_schema": t["function"].get("parameters") or {"type": "object", "properties": {}},
            }
            for t in tools
        ]
    return body


def _from_anthropic(j: Any) -> dict[str, Any]:
    text: list[str] = []
    calls: list[dict[str, Any]] = []
    for b in (j.get("content") if isinstance(j, dict) else None) or []:
        if not isinstance(b, dict):
            continue
        if b.get("type") == "text":
            text.append(str(b.get("text", "")))
        elif b.get("type") == "tool_use":
            calls.append(
                {
                    "id": str(b.get("id")),
                    "type": "function",
                    "function": {
                        "name": str(b.get("name")),
                        "arguments": wire_json.dumps(b.get("input") or {}).decode(),
                    },
                }
            )
    msg: dict[str, Any] = {"role": "assistant", "content": "".join(text) or None}
    if calls:
        msg["tool_calls"] = calls
    return msg


async def chat(
    transport: Transport,
    preset: Preset,
    row: dict[str, Any],
    key: str | None,
    model: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None,
    timeout: float,
    *,
    output_limit: int | None = None,
) -> dict[str, Any]:
    """One non-streaming completion. Returns an OpenAI-shaped assistant message."""
    headers = build_headers(preset, row, key)
    if preset.protocol == "anthropic":
        body = {"model": model, **_to_anthropic(messages, tools)}
        if output_limit is not None:
            body["max_tokens"] = output_limit
        j = await _call(transport, "POST", chat_url(preset, row), headers, body, timeout, key)
        msg = _from_anthropic(j)
        usage = _usage(j.get("usage") if isinstance(j, dict) else None, "input_tokens", "output_tokens")
    else:
        body = {"model": model, "messages": messages}
        if output_limit is not None:
            body["max_completion_tokens" if preset.id == "openai" else "max_tokens"] = output_limit
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        j = await _call(transport, "POST", chat_url(preset, row), headers, body, timeout, key)
        try:
            raw = j["choices"][0]["message"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError("the provider's answer has no choices[0].message") from None
        usage = _usage(j.get("usage") if isinstance(j, dict) else None, "prompt_tokens", "completion_tokens")
        msg = {"role": "assistant", "content": _text(raw.get("content"))}
        calls = raw.get("tool_calls")
        if isinstance(calls, list) and calls:
            msg["tool_calls"] = [
                {
                    "id": str(c.get("id") or f"call_{i}"),
                    "type": "function",
                    "function": {
                        "name": str((c.get("function") or {}).get("name")),
                        "arguments": str((c.get("function") or {}).get("arguments") or "{}"),
                    },
                }
                for i, c in enumerate(calls)
                if isinstance(c, dict)
            ]
    if not msg.get("content") and not msg.get("tool_calls"):
        raise ProviderError("the provider returned an empty answer")
    if usage:
        msg["usage"] = usage
    return msg


def _usage(u: Any, k_in: str, k_out: str) -> dict[str, int] | None:
    """The provider's own token counts, when it sent whole numbers."""
    if not isinstance(u, dict):
        return None
    a, b = u.get(k_in), u.get(k_out)
    if isinstance(a, int) and isinstance(b, int) and not isinstance(a, bool) and not isinstance(b, bool):
        return {"in": max(0, a), "out": max(0, b)}
    return None


# ---- streaming ---------------------------------------------------------------------------------------


def aiohttp_stream_transport(*, allow_private: bool, destination: Callable[[str],bool]=ai_destination) -> StreamTransport:
    """The real streaming transport: same URL checks as ``aiohttp_transport``, no redirects, bounded output."""
    import aiohttp

    async def stream(
        method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
    ) -> AsyncIterator[tuple[str, Any]]:
        if not destination(url):
            raise UnsafeUrl("Destination is not approved")
        check_url(url, allow_private=False)
        u = urlsplit(url)
        if not EGRESS:
            await check_resolved(
                u.hostname or "", u.port or (443 if u.scheme == "https" else 80), allow_private=allow_private
            )
        total = 0
        try:
            async with (
                aiohttp.ClientSession(
                    proxy=EGRESS,
                    connector=aiohttp.TCPConnector(resolver=PublicResolver()),
                    timeout=aiohttp.ClientTimeout(total=timeout, sock_read=timeout), auto_decompress=True
                ) as s,
                s.request(method, url, headers=headers, data=body, allow_redirects=False) as r,
            ):
                yield ("status", r.status)
                async for chunk in r.content.iter_any():
                    total += len(chunk)
                    if total > MAX_STREAM_BYTES:
                        raise ProviderError("the streamed answer was larger than 400 KB")
                    yield ("chunk", chunk)
        except TimeoutError as e:
            raise ProviderError(f"timed out after {timeout:.0f} s") from e
        except aiohttp.ClientError as e:
            raise ProviderError(f"connection failed ({type(e).__name__})") from e

    return stream


def _sse_events(buf: bytearray) -> list[tuple[str, str]]:
    """Pops complete server-sent events from ``buf``. Each is (event name, data text)."""
    out: list[tuple[str, str]] = []
    while True:
        text = bytes(buf)
        cut = -1
        for sep in (b"\r\n\r\n", b"\n\n"):
            i = text.find(sep)
            if i != -1 and (cut == -1 or i < cut):
                cut, n = i, len(sep)
        if cut == -1:
            return out
        raw = text[:cut].decode("utf-8", "replace")
        del buf[: cut + n]
        name, data = "message", []
        for line in raw.splitlines():
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data.append(line[5:].lstrip())
        if data:
            out.append((name, "\n".join(data)))


async def chat_stream(
    transport: StreamTransport,
    preset: Preset,
    row: dict[str, Any],
    key: str | None,
    model: str,
    messages: list[dict[str, Any]],
    timeout: float,
) -> AsyncIterator[tuple[str, Any]]:
    """Streams one completion. Yields ("delta", text) and, at the end, ("usage", {"in", "out"}) when the provider
    sent counts. Raises ProviderError for an HTTP error or a broken stream; nothing yielded before an error may be
    treated as a complete answer."""
    secrets = [key] if key else []
    headers = {**build_headers(preset, row, key), "accept": "text/event-stream"}
    anth = preset.protocol == "anthropic"
    body = (
        {"model": model, **_to_anthropic(messages, None), "stream": True}
        if anth
        else {"model": model, "messages": messages, "stream": True}
    )
    status = 0
    err = bytearray()
    buf = bytearray()
    usage_in = usage_out = None
    got_text = False
    try:
        async for kind, val in transport("POST", chat_url(preset, row), headers, wire_json.dumps(body), timeout):
            if kind == "status":
                status = int(val)
                continue
            if not 200 <= status < 300:
                err.extend(val)
                continue
            buf.extend(val)
            for name, data in _sse_events(buf):
                if data.strip() == "[DONE]":
                    continue
                try:
                    j = wire_json.loads(data)
                except wire_json.JSONDecodeError:
                    continue
                if not isinstance(j, dict):
                    continue
                if anth:
                    t = j.get("type") or name
                    if t == "content_block_delta":
                        d = j.get("delta") or {}
                        if d.get("type") == "text_delta" and d.get("text"):
                            got_text = True
                            yield ("delta", str(d["text"]))
                    elif t == "message_start":
                        u = (j.get("message") or {}).get("usage") or {}
                        if isinstance(u.get("input_tokens"), int):
                            usage_in = u["input_tokens"]
                    elif t == "message_delta":
                        u = j.get("usage") or {}
                        if isinstance(u.get("output_tokens"), int):
                            usage_out = u["output_tokens"]
                    elif t == "error":
                        raise ProviderError(
                            redact(
                                str((j.get("error") or {}).get("message") or "stream error")[:200], secrets
                            )
                        )
                else:
                    if isinstance(j.get("error"), dict):
                        raise ProviderError(
                            redact(str(j["error"].get("message") or "stream error")[:200], secrets)
                        )
                    ch = (
                        (j.get("choices") or [{}])[0]
                        if isinstance(j.get("choices"), list) and j["choices"]
                        else {}
                    )
                    txt = _text((ch.get("delta") or {}).get("content")) if isinstance(ch, dict) else None
                    if txt:
                        got_text = True
                        yield ("delta", txt)
                    u = _usage(j.get("usage"), "prompt_tokens", "completion_tokens")
                    if u:
                        usage_in, usage_out = u["in"], u["out"]
    except (ProviderError, UnsafeUrl):
        raise
    except Exception as e:
        raise ProviderError(redact(f"stream failed ({type(e).__name__})", secrets)) from None
    if not 200 <= status < 300:
        raise ProviderError(_error_text(HttpResult(status, bytes(err)), secrets), status)
    if not got_text:
        raise ProviderError("the provider streamed no text")
    if usage_in is not None or usage_out is not None:
        yield ("usage", {"in": usage_in or 0, "out": usage_out or 0})
