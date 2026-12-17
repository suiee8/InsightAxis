"""Read-only verification of the registered Phase 25 replay on the current runtime."""

import json
from unittest.mock import patch

from insightaxis_api import record_json
from phase25_data import ROOT, SYMBOLS, acquire, fingerprint, rest
from phase25_replay import LEGACY, family_for, score, specs_for
from phase25_runtime import registered_family


def verify():
    family = registered_family()
    parent = json.loads(LEGACY.read_bytes())["family"]
    if family_for(parent, family["inputs"]) != family:
        raise ValueError("Family mismatch")
    trials = {
        t["id"]: t
        for t in json.loads(LEGACY.with_name("phase25.json").read_bytes())["trials"]
    }
    if specs_for(family) != {key: t["spec"] for key, t in trials.items()}:
        raise ValueError("Registration mismatch")
    count = 0
    with patch.object(rest, "get", side_effect=ValueError("Missing offline receipt")):
        for symbol in SYMBOLS:
            series, ctx, meta = acquire(symbol)
            if meta != family["inputs"][symbol]:
                raise ValueError("Input mismatch " + symbol)
            for key, trial in trials.items():
                spec = trial["spec"]
                if spec["symbol"] != symbol:
                    continue
                rows, result = score(spec, series, ctx, meta)
                saved = (ROOT / f"{key}.json").read_bytes()
                if record_json.dumps(rows) != saved or result != trial["result"]:
                    raise ValueError("Replay mismatch " + key)
                count += len(rows)
                print("Verified", symbol, spec["timeframe"], len(rows), flush=True)
            del series
    return {"family": fingerprint(family), "trials": len(trials), "rows": count}


if __name__ == "__main__":
    print(json.dumps(verify()))
