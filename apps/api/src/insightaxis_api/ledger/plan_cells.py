"""Descriptive cells only. Never supply classifier scores or promotion inputs."""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).with_suffix(".json")
DIGEST = "28a827595d360f75c7afe3a777abe7d68044c8c6c87a0ae4774ee0e5590b968f"


@lru_cache(maxsize=1)
def _read(path, modified):
    raw = path.read_bytes().rstrip(b"\r\n")
    if hashlib.sha256(raw).hexdigest() != DIGEST:
        raise ValueError("Invalid development data")
    return json.loads(raw)


def cell(symbol, tf, observed):
    try:
        doc = _read(PATH, PATH.stat().st_mtime_ns)
        if observed < doc["cutoff"]:
            return None
        key = symbol.split("/")[0] + "USDT/" + tf
        return {
            **doc["cells"][key],
            "periodEnd": doc["cutoff"],
            "fingerprint": DIGEST,
            "weight": doc["weight"],
            "multiple": doc["multiple"],
            "scope": key,
        }
    except (ValueError, OSError, KeyError):
        return None
