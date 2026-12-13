"""Read-only research display. No ability to change model eligibility."""

import hashlib
import json
import time
from pathlib import Path

from ..timeframes import Timeframe
from .perp_models import CONTRACTS


def snapshot(root: Path, symbol: str, timeframe: Timeframe | None = None):
    try:
        envelope = json.loads((root / "phase25" / "progress.json").read_bytes())
        data = envelope["data"]
        if (
            hashlib.sha256(json.dumps(data, sort_keys=True, allow_nan=False).encode()).hexdigest()
            != envelope["hash"]
        ):
            raise ValueError("Bad evidence digest")
        rows = data["rows"]
        if not 0 <= time.time() * 1000 - data["updated"] <= 26 * 3600000:
            raise ValueError("Stale research snapshot")
        expected = {(s.split("/")[0] + "USDT", tf.value) for s in CONTRACTS for tf in Timeframe}
        if len(rows) != 44 or {(r["symbol"], r["tf"]) for r in rows} != expected:
            raise ValueError("Unexpected market coverage")
        if any(
            r["status"]
            not in {"Insufficient evidence", "Collecting history", "Data unavailable", "Testing", "Failed"}
            for r in rows
        ):
            raise ValueError("Incomplete evidence")
    except (OSError, TypeError, KeyError, ValueError):
        rows = []
    key = symbol.split("/")[0] + "USDT"
    result = []
    for tf in Timeframe:
        if timeframe and tf != timeframe:
            continue
        row = next((r for r in rows if r["symbol"] == key and r["tf"] == tf.value), None)
        result.append(
            row
            or {
                "symbol": key,
                "tf": tf.value,
                "status": "Data unavailable",
                "reason": "Verified research snapshot unavailable",
            }
        )
    return {"symbol": symbol, "rows": result, "enabled": False}
