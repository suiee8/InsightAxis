"""Service authentication before routing, including upgrades and session RPCs."""

import asyncio
import hashlib
import hmac
import re
import sqlite3
import time
from contextlib import closing

from fastapi import HTTPException, Request
from starlette.datastructures import Headers
from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse

from . import wire_json
from .middleware import TokenBucketLimiter

PUBLIC = {("GET", "/health")}


def claim(path, nonce, now):
    # One atomic claim across processes and short restarts. Only random nonces are stored.
    if path.is_symlink() or path.resolve() != path.absolute():
        raise sqlite3.OperationalError("Unsafe nonce location")
    with closing(sqlite3.connect(path, timeout=1)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS used(nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL)")
        db.execute("CREATE INDEX IF NOT EXISTS expiry ON used(expires)")
        db.execute("DELETE FROM used WHERE expires < ?", (now,))
        return db.execute("INSERT OR IGNORE INTO used VALUES (?,?)", (nonce, now + 65)).rowcount == 1


async def validate_query(request: HTTPConnection):
    route = request.scope["route"]
    allowed = {field.alias for field in route.dependant.query_params}
    params = request.query_params
    if (
        len(params.multi_items()) != len(params)
        or set(params) - allowed
        or any(len(v) > 2048 or any(ord(c) < 32 for c in v) for v in params.values())
        or any(
            k in params and (not re.fullmatch(r"[0-9]{1,7}", params[k]) or int(params[k]) > 1000000)
            for k in ("offset", "page")
        )
    ):
        raise HTTPException(422, "Invalid query.")


class Boundary:
    def __init__(self, app, settings):
        self.app = app
        self.settings = settings
        self.attempts = TokenBucketLimiter(2400, 400)
        self.jobs = asyncio.Semaphore(2)
        self.pending = 0
        self.quota = TokenBucketLimiter(30, 8)

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        ws = scope["type"] == "websocket"
        method = scope.get("method", "WS")
        path = scope["path"]
        if (method, path) in PUBLIC and scope["query_string"]:
            return await JSONResponse({}, 400)(scope, receive, send)
        if (method, path) in PUBLIC and (
            self.settings.app_mode == "private-host" or "x-ia-signature" not in Headers(scope=scope)
        ):
            return await JSONResponse({"status": "ok", "mode": self.settings.app_mode})(scope, receive, send)

        async def refuse(status=401, detail="unauthorized"):
            if ws:
                return await send({"type": "websocket.close", "code": 1008})
            await JSONResponse({"detail": detail}, status)(scope, receive, send)

        peer = (scope.get("client") or ("unknown",))[0]
        if self.attempts.take(peer):
            return await refuse(429, "Too many requests.")
        h = Headers(scope=scope)
        if any(
            len(h.getlist(k)) > 1
            for k in h
            if k.startswith("x-ia-") or k in ("content-length", "content-type")
        ):
            return await refuse()
        at, nonce, digest = (h.get("x-ia-" + k, "") for k in ("at", "nonce", "digest"))
        now = int(time.time())
        if (
            "x-ia-token" in h
            or not re.fullmatch("[0-9]{10}", at)
            or abs(now - int(at)) > 30
            or not re.fullmatch("[0-9a-f]{32}", nonce)
            or not re.fullmatch("[0-9a-f]{64}", digest)
        ):
            return await refuse()
        target = scope["raw_path"] + (b"?" + scope["query_string"] if scope["query_string"] else b"")
        if (
            len(target) > 8192
            or not target.isascii()
            or re.search(rb"(?i)%2f|%5c|%00|%(?![a-f0-9]{2})", scope["raw_path"])
        ):
            return await refuse(400, "Invalid target.")
        key = scope["app"].state.api_token.encode()
        message = "\n".join(
            [
                "ia1",
                at,
                nonce,
                method,
                target.decode(),
                digest,
                *(h.get("x-ia-" + k, "") for k in ("session", "worker", "proof")),
            ]
        )
        if not hmac.compare_digest(
            hmac.digest(key, message.encode(), "sha256").hex().encode(), h.get("x-ia-signature", "").encode()
        ):
            return await refuse()
        limit = self.settings.max_body_bytes
        if path == "/api/v1/replay/runs":
            limit = max(limit, 4000000)
        if path == "/internal/session":
            limit = 4096
        body = bytearray()
        if not ws:
            try:
                async with asyncio.timeout(10):
                    async for part in Request(scope, receive).stream():
                        if len(body) + len(part) > limit:
                            return await refuse(413, "request body too large")
                        body.extend(part)
            except TimeoutError:
                return await refuse(408, "Request timeout.")
        if not hmac.compare_digest(hashlib.sha256(body).hexdigest(), digest):
            return await refuse()
        if body:
            if (
                method in ("GET", "HEAD", "DELETE")
                or h.get("content-type", "").split(";")[0].strip().lower() != "application/json"
            ):
                return await refuse(415, "Send JSON.")
            try:
                wire_json.loads(body)
            except (ValueError, RecursionError):
                return await refuse(400, "Invalid JSON.")
        try:
            if not await asyncio.to_thread(
                claim, self.settings.data_dir / "request-nonces.sqlite", nonce, int(time.time())
            ):
                return await refuse()
        except sqlite3.Error:
            return await refuse(503, "Authentication unavailable.")
        # Internal ASGI state cannot be supplied through HTTP headers.
        scope["ia.verified"] = True
        if (method, path) == ("GET", "/internal/ready") and not scope["query_string"]:
            state = scope["app"].state
            ready = all(not task.done() for task in state.required_tasks)
            if self.settings.app_mode == "private-host":
                ready = ready and await asyncio.to_thread(state.sessions.ready)
            return await JSONResponse(
                {"ready": ready}, 200 if ready else 503, headers={"cache-control": "no-store"}
            )(scope, receive, send)
        if ws:
            return await self.app(scope, receive, send)
        delivered = started = False

        async def replay():
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        async def track(event):
            nonlocal started
            if event["type"] == "http.response.start":
                started = True
            await send(event)

        costly = method == "POST" and any(
            part in path for part in ("/backtest", "/replay/runs", "/fit", "/train")
        )
        try:
            async with asyncio.timeout(125):
                if not costly:
                    return await self.app(scope, replay, track)
                if self.pending >= 8 or self.quota.take(peer):
                    return await refuse(429, "Job capacity exceeded.")
                self.pending += 1
                try:
                    async with self.jobs:
                        await self.app(scope, replay, track)
                finally:
                    self.pending -= 1
        except TimeoutError:
            if started:
                raise
            await refuse(504, "Request timeout.")
