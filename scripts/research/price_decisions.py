"""Reconstruct frozen decision inputs without changing registrations or outcomes."""

import json
import subprocess

import numpy as np
from audit_stop_replay import FAMILY
from stop_replay import ENGINE, OUT, SCOPE, STEP, digest, fingerprint, load

CACHE = OUT / "price-audit"


def segments(name):
    family = json.loads((OUT / f"family-{FAMILY}.json").read_bytes())
    if (
        fingerprint(family) != FAMILY
        or digest(ENGINE.read_bytes()) != family["code"][str(ENGINE)]
    ):
        raise ValueError("engine identity")
    meta, data = load(name)
    if meta != family["inputs"][name]:
        raise ValueError("changed source")
    bars = data["bars"]
    for fine in np.split(bars, np.flatnonzero(np.diff(bars[:, 0]) != STEP) + 1):
        yield fine, data


def decisions(symbol, tf, fine):
    if tf not in ("5m", "15m"):
        raise ValueError("unsupported frozen worker")
    raw = fine.astype("<f8").tobytes()
    key = fingerprint([FAMILY, symbol, tf, digest(raw)])
    path = CACHE / (key + ".json")
    if not path.exists():
        payload = subprocess.check_output(["node", str(ENGINE), symbol, tf], input=raw)
        parsed = json.loads(payload)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps([fingerprint(parsed), parsed]))
        tmp.replace(path)
    checksum, parsed = json.loads(path.read_bytes())
    if fingerprint(parsed) != checksum:
        raise ValueError("decision digest")
    return parsed


if __name__ == "__main__":
    CACHE.mkdir(exist_ok=True)
    for symbol, start, tf in SCOPE:
        for fine, _ in segments(symbol + "-" + start):
            print(symbol, start, tf, len(decisions(symbol, tf, fine)), flush=True)
