"""Local access protection for the routes that use stored keys or change data.

The browser never holds the token. The web server (Next) sends it as ``x-ia-token`` on every call it
makes to these routes. Market-data routes stay open, as before. The token comes from ``IA_API_TOKEN``, or from
a file created on first start (mode set by ``IA_API_TOKEN_FILE_MODE``), so a second local process or a web
page that can reach the port still cannot use your provider keys.
"""

from __future__ import annotations

import hmac
import os
import secrets
from pathlib import Path

from fastapi import HTTPException, Request

MIN_TOKEN_CHARS = 24
HEADER = "x-ia-token"


def load_api_token(env_value: str | None, path: Path, mode: int = 0o600) -> str:
    if env_value:
        if len(env_value) < MIN_TOKEN_CHARS:
            raise ValueError(f"IA_API_TOKEN must be at least {MIN_TOKEN_CHARS} characters")
        return env_value
    if path.exists():
        value = path.read_text().strip()
        if len(value) >= MIN_TOKEN_CHARS:
            return value
    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w") as f:
        f.write(value)
    os.chmod(path, mode)
    return value


def require_token(request: Request) -> None:
    """FastAPI dependency. 401 with no detail about what was wrong."""
    expected = getattr(request.app.state, "api_token", None)
    if expected is None:
        raise HTTPException(503, "starting")
    given = request.headers.get(HEADER, "")
    if not hmac.compare_digest(given.encode(), expected.encode()):
        raise HTTPException(401, "unauthorized")
