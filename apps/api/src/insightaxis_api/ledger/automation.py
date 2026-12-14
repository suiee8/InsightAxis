"""Local, versioned Phase 28 receipts. Never an input to promotion or trial scoring."""

import hashlib
import json
import os
import tempfile
import time
from pathlib import Path

from . import plan_cells

SYMBOLS = ("BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT")
MINUTES = {
    "1m": 1,
    "3m": 3,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "2h": 120,
    "4h": 240,
    "6h": 360,
    "12h": 720,
    "1d": 1440,
}
SCOPES = {f"{s}/{tf}" for s in SYMBOLS for tf in MINUTES}
VERSION = "phase28-v1"


def now():
    return time.time_ns() // 1_000_000


def encode(data):
    return json.dumps(data, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def atomic(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as target:
        target.write(raw)
        target.flush()
        os.fsync(target.fileno())
    try:
        os.replace(target.name, path)
    finally:
        Path(target.name).unlink(missing_ok=True)


def put(path, data):
    h = sha(encode(data))
    atomic(path, encode({"data": data, "sha256": h}))
    return h


def read(path, default=None):
    if not path.is_file():
        return default
    obj = json.loads(path.read_bytes())
    if sha(encode(obj["data"])) != obj["sha256"]:
        raise ValueError("Bad automation receipt")
    return obj["data"]


def snapshot(folder, clock):
    # Roll back automatically if a published file is damaged or from the future.
    for name in ("current", "previous"):
        try:
            ref = read(folder / (name + ".json"))
            if not ref:
                continue
            key = ref["digest"]
            if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
                continue
            raw = (folder / "versions" / (key + ".json")).read_bytes()
            if sha(raw) != key:
                continue
            d = json.loads(raw)
            if (
                d["version"] == VERSION
                and d["parent"] == plan_cells.DIGEST
                and set(d["cells"]) == SCOPES
                and d["cutoff"] <= d["published"] <= clock
            ):
                return d, key, name
        except (OSError, KeyError, TypeError, ValueError):
            continue
    return None


def development(folder, symbol, tf, observed):
    base = plan_cells.cell(symbol, tf, observed)
    if not base:
        return None
    snap = snapshot(folder, observed)
    if snap:
        doc, h, _ = snap
        row = doc["cells"].get(base["scope"])
        if row and row["periodEnd"] <= observed and row["periodEnd"] >= base["periodEnd"]:
            return {**base, **row, "fingerprint": h}
    return base


def control(folder, command):
    if command not in ("pause", "resume", "refresh"):
        raise ValueError("Invalid action")
    if command == "refresh":
        put(folder / "request.json", {"requested": now()})
    else:
        put(folder / "control.json", {"paused": command == "pause", "at": now()})
    return {"accepted": command}


def paused(folder):
    return read(folder / "control.json", {}).get("paused", False)
