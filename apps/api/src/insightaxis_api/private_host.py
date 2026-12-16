"""Require the internal service token on the private network, including the WebSocket handshake."""

import asyncio
import hmac
import secrets
import sqlite3
import time
from typing import Literal

import orjson
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .security import HEADER
from .sessions import Sessions


class PrivateHostMiddleware:
    def __init__(
        self, app: ASGIApp, token: str, sessions: Sessions, mode: Literal["private-host"] = "private-host"
    ) -> None:
        self.app = app
        self.token = token.encode()
        self.mode = mode
        self.sessions = sessions

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        if scope["type"] == "http" and scope["path"] == "/health" and scope["method"] == "GET":
            await JSONResponse({"status": "ok", "mode": self.mode})(scope, receive, send)
            return
        got = dict(scope["headers"]).get(HEADER.encode(), b"")
        if not hmac.compare_digest(got, self.token):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await JSONResponse({"detail": "unauthorized"}, status_code=401)(scope, receive, send)
            return
        headers = dict(scope["headers"])
        path = scope["path"]
        try:
            if path == "/internal/session" and scope["type"] == "http" and scope["method"] == "POST":
                req = Request(scope, receive)
                body = bytearray()
                async for part in req.stream():
                    if len(body) + len(part) > 4096:
                        await JSONResponse({}, 413)(scope, receive, send)
                        return
                    body.extend(part)
                if not hmac.compare_digest(
                    headers.get(b"x-ia-proof", b""), self.sessions.mac(b"auth:" + body).encode()
                ):
                    await JSONResponse({}, 403)(scope, receive, send)
                    return
                result = await asyncio.to_thread(self.sessions.command, orjson.loads(body))
                await JSONResponse(
                    result or {}, 200 if result else 403, headers={"cache-control": "no-store"}
                )(scope, receive, send)
                return
            handle = headers.get(b"x-ia-session", b"").decode("ascii")
            worker = not handle and hmac.compare_digest(
                headers.get(b"x-ia-worker", b""), self.sessions.mac(b"worker:v1").encode()
            )
            status = await asyncio.to_thread(
                self.sessions.authorize, handle, worker, scope.get("method", "WS"), path
            )
            if status == 200 and "export" in Request(scope).query_params:
                status = (
                    200
                    if await asyncio.to_thread(
                        self.sessions.command,
                        dict(op="export", handle=handle, at=int(time.time()), request=secrets.token_hex(24)),
                    )
                    else 403
                )
        except (ValueError, TypeError, KeyError, sqlite3.Error):
            status = 503
        if status != 200:
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await JSONResponse({"detail": "Access denied."}, status)(scope, receive, send)
            return
        await self.app(scope, receive, send)
