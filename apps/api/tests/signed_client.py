"""Test adapter for a web server with an in-memory fixture key."""

import hashlib
import hmac
import secrets
import time

from fastapi.testclient import TestClient as RawClient


def sign(request, key):
    h = request.headers
    at = str(int(time.time()))
    nonce = secrets.token_hex(16)
    digest = hashlib.sha256(request.read()).hexdigest()
    method = "WS" if request.url.scheme in ("ws", "wss") else request.method
    message = "\n".join(
        [
            "ia1",
            at,
            nonce,
            method,
            request.url.raw_path.decode(),
            digest,
            *(h.get("x-ia-" + k, "") for k in ("session", "worker", "proof")),
        ]
    )
    h.update(
        {
            "x-ia-at": at,
            "x-ia-nonce": nonce,
            "x-ia-digest": digest,
            "x-ia-signature": hmac.digest(key.encode(), message.encode(), "sha256").hex(),
        }
    )
    return request


class TestClient(RawClient):
    __test__ = False
    signed_by_default = True

    def send(self, request, **kwargs):
        key = request.headers.pop("x-ia-token", None)
        if key or self.signed_by_default:
            sign(request, key or self.app.state.api_token)
        return super().send(request, **kwargs)


class Anonymous(TestClient):
    signed_by_default = False
