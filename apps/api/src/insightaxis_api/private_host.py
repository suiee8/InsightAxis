"""Require the internal service token on the private network, including the WebSocket handshake."""

import hmac
from typing import Literal

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .security import HEADER


class PrivateHostMiddleware:
    def __init__(self, app: ASGIApp, token: str, mode: Literal["private-host"] = "private-host") -> None:
        self.app = app
        self.token = token.encode()
        self.mode = mode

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
        await self.app(scope, receive, send)
