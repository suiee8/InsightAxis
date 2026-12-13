"""Analyze consumes only pinned, holdout-isolated support. No score is inferred from fill counts."""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

REPORT = "b6a7d113638f0276793ed06dca009b2285a2fea7e31bb62d39981e88128c0cdb"
PATH = Path(__file__).with_suffix(".json")


@lru_cache(maxsize=1)
def load(path, mtime):
    data = json.loads(path.read_bytes())
    encoded = json.dumps(data, sort_keys=True, allow_nan=False).encode()
    if hashlib.sha256(encoded).hexdigest() != REPORT:
        raise ValueError("Replay support digest")
    return data


def blockers(row):
    reasons = []
    if row["bars"] < 1051:
        reasons.append("Insufficient contiguous bars for the first settled decision")
    if min(row["folds"]) < 30 or row["pairs"] < 90:
        reasons.append("Fewer than 30 pairs in at least one block")
    if row["days"] < 30:
        reasons.append("Fewer than 30 occupied UTC days")
    if min(row["fills"]) < 30:
        reasons.append("Fewer than 30 fills per diagnostic arm")
    if row["guarded"] < 30:
        reasons.append("Fewer than 30 guarded fills")
    if row["funded"] < 0.8 * row["active"]:
        reasons.append("Funding coverage below 80%")
    return reasons


def status(symbol, tf):
    try:
        rows = load(PATH, PATH.stat().st_mtime_ns)[symbol.split("/")[0] + "USDT/" + tf]
        trials = [dict(**row, blockers=blockers(row)) for row in rows]
    except (OSError, KeyError, ValueError, TypeError):
        trials = []
    # Even a supported volatility-stop comparison does not qualify a calibrated ranking policy.
    reasons = ["No approved paired policy for this contract and interval"]
    if not trials:
        reasons.append("Verified replay support unavailable")
    elif all(t["blockers"] for t in trials):
        reasons.append("No individual run meets the replay support gates")
    return {
        "report": REPORT if trials else None,
        "barriers": [],
        "replays": trials,
        "models": [
            {
                "model": "Paired replay",
                "status": "disabled" if trials else "unavailable",
                "valid": False,
                "trials": [t["trial"] for t in trials],
                "reason": ". ".join(reasons),
            },
            {
                "model": "Calibrated classifier",
                "status": "unavailable",
                "valid": False,
                "trials": [],
                "reason": "No eligible out-of-sample probability and return calibration for this policy.",
            },
        ],
    }
