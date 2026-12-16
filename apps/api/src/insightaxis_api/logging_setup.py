"""Structured JSON logging (one object per line) on stdout."""

from __future__ import annotations

import logging
import sys
import time
from typing import Any

from . import wire_json

# Avoid attempting to recognize arbitrary secrets inside a free-form error.
# Only fixed operational event names and typed, low-cardinality fields leave the process.
_EVENTS = {"request", "startup", "shutdown", "market prewarm failed", "privacy", "security-threshold"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        name = record.msg if isinstance(record.msg, str) and record.msg in _EVENTS else "service"
        payload: dict[str, Any] = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
            + f".{int(record.msecs):03d}Z",
            "level": logging.getLevelName(record.levelno).lower(),
            "event": name,
        }
        if name == "request":
            for field in ("status", "duration_ms"):
                value = getattr(record, field, None)
                if type(value) in (int, float) and 0 <= value < 1_000_000:
                    payload[field] = value
            if getattr(record, "method", None) in ("GET", "POST", "PUT", "DELETE", "PATCH"):
                payload["method"] = record.method
        if name == "privacy" and getattr(record, "operation", None) in ("clear", "export"):
            payload["operation"] = record.operation
            payload["outcome"] = "completed" if getattr(record, "outcome", None) == "completed" else "failed"
        if record.exc_info:
            payload["exception"] = True
        return wire_json.dumps(payload).decode()


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level.upper())
    # Uvicorn's access log duplicates our request log; keep its error log.
    logging.getLogger("uvicorn.access").disabled = True
    for name in ("uvicorn", "uvicorn.error"):
        lg = logging.getLogger(name)
        lg.handlers[:] = []
        lg.propagate = True
