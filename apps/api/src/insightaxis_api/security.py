"""Server-only signing material and FastAPI verification dependency."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

from fastapi import HTTPException, Request

MIN_TOKEN_CHARS = 24


def load_api_token(env_value: str | None, path: Path, mode: int = 0o600) -> str:
    if env_value:
        if len(env_value) < MIN_TOKEN_CHARS:
            raise ValueError(f"IA_API_TOKEN must be at least {MIN_TOKEN_CHARS} characters")
        return env_value
    if mode not in (0o600, 0o640):
        raise ValueError("Token file mode must be 600 or 640")
    if path.is_symlink() or path.resolve() != path.absolute() or (path.exists() and not path.is_file()):
        raise ValueError("Unsafe token path")
    if path.exists():
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
        with os.fdopen(fd, "r") as existing:
            if os.name == "posix":
                os.fchmod(fd, 0o640 if mode == 0o640 else 0o600)
            value = existing.read().strip()
            if len(value) >= MIN_TOKEN_CHARS:
                return value
    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value)
        if os.name == "posix" and mode == 0o640:
            f.flush()
            os.fchmod(fd, 0o640)
    return value


def require_token(request: Request) -> None:
    """FastAPI dependency. 401 with no detail about what was wrong."""
    if not request.scope.get("ia.verified"):
        raise HTTPException(401, "unauthorized")


def require_strong_keys(*secrets_in):
    """Reject missing, reused, predictable or low-diversity deployment material."""
    values = [v.get_secret_value() if v else "" for v in secrets_in]
    if len(set(values)) != len(values) or any(
        not 32 <= len(v) <= 512
        or not v.isascii()
        or not v.isprintable()
        or v.strip() != v
        or len(set(v)) < 12
        or v in (v + v)[1:-1]
        or any(marker in v.lower() for marker in ("changeme", "replace-me", "example", "password"))
        for v in values
    ):
        raise ValueError("Supply distinct strong random service, session and encryption keys.")
