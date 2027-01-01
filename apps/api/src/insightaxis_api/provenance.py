"""Stable input and source digests for the application backtest and replay paths."""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
from functools import cache
from pathlib import Path
from typing import Any

import numpy as np
from fastapi import HTTPException

from insightaxis_api import record_json

from .ledger.risk import BOOTSTRAP_SEED
from .store import Bars

COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")


def json_sha256(value: object) -> str:
    return hashlib.sha256(record_json.dumps(value, sort_keys=True)).hexdigest()


def candles_sha256(bars: Bars) -> str:
    digest = hashlib.sha256(b"insightaxis/candles/v1\0")
    for column, values in (
        ("ts", bars.ts),
        ("o", bars.o),
        ("h", bars.h),
        ("l", bars.l),
        ("c", bars.c),
        ("v", bars.v),
        ("bv", bars.buy_volume()),
    ):
        digest.update(column.encode() + b"\0")
        normalized = np.array(values, dtype="<i8" if column == "ts" else "<f8", copy=True)
        if column != "ts":
            normalized[np.isnan(normalized)] = np.nan
            normalized[normalized == 0.0] = 0.0
        digest.update(len(normalized).to_bytes(8, "little"))
        digest.update(normalized.tobytes())
    return digest.hexdigest()


@cache
def _git_head() -> str:
    # Cache the revision of this running process, never a timeout or a failed lookup.
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"],  # noqa: S607
        cwd=Path(__file__).resolve().parent,
        capture_output=True,
        text=True,
        check=True,
        timeout=2,
    ).stdout.strip()
    if not COMMIT_RE.fullmatch(head):
        raise ValueError("Invalid Git revision")
    return head


def code_commit() -> str | None:
    for key in ("IA_CODE_COMMIT", "GITHUB_SHA"):
        configured = os.environ.get(key, "")
        if COMMIT_RE.fullmatch(configured):
            return configured
    try:
        return _git_head()
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def require_code_commit() -> str:
    revision = code_commit()
    if revision is None:
        raise HTTPException(
            503, "Run provenance needs a Git commit. Set IA_CODE_COMMIT to the 40-character source revision."
        )
    return revision


@cache
def source_sha256(*files: str) -> str:
    base = Path(__file__).resolve().parent
    return json_sha256(
        {f: hashlib.sha256((base / f).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for f in files}
    )


def record(
    *,
    revision: str,
    data_sha256: str,
    engine_fingerprint: str,
    cost_model: dict[str, Any],
    code_sha256: str,
    **inputs: Any,
) -> dict[str, Any]:
    return {
        "data_sha256": data_sha256,
        "code_commit": revision,
        "code_sha256": code_sha256,
        "engine_fingerprint": engine_fingerprint,
        "cost_model": cost_model,
        "random_seed": BOOTSTRAP_SEED,
        **inputs,
    }
