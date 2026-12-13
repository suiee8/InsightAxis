"""Publish only aggregate support from the three registered, calendar-isolated replays."""

import hashlib
import json
from pathlib import Path

SOURCES = ("price-replay-results", "interval-recovery", "phase25")
OUTPUT = Path("apps/api/src/insightaxis_api/ledger/replay_support.json")


def digest(obj):
    return hashlib.sha256(
        json.dumps(obj, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()


def extract():
    matrix = {}
    seen = set()
    for name in SOURCES:
        report = json.loads(Path(f"docs/{name}.json").read_bytes())
        family = digest(report["manifest" if name == SOURCES[0] else "family"])
        for row in report["trials"]:
            spec, result = row["spec"], row["result"]
            if (
                spec["family"] != family
                or digest(spec) != row["id"]
                or row["id"] in seen
            ):
                raise ValueError("Unexpected trial identity")
            seen.add(row["id"])
            sample = result["diagnostic"]
            if sample["n"] == 0:
                sample = {"folds": [0, 0, 0], "days": 0, **sample}
            if result["status"] != "disabled" or sum(sample["folds"]) != sample["n"]:
                raise ValueError("Re-review changed study")
            key = spec["symbol"] + "/" + spec["timeframe"]
            matrix.setdefault(key, []).append(
                {
                    "trial": row["id"],
                    "end": spec["boundaries"][-1],
                    "bars": result["longest"],
                    "pairs": sample["n"],
                    "folds": sample["folds"],
                    "fills": sample["acted"],
                    "guarded": result["gated"]["acted"][1],
                    "days": sample["days"],
                    "funded": sample["covered"],
                    "active": sample["active"],
                }
            )
    if len(seen) != 62 or len(matrix) != 44:
        raise ValueError("Incomplete replay coverage")
    return matrix


if __name__ == "__main__":
    matrix = extract()
    OUTPUT.write_bytes((json.dumps(matrix, sort_keys=True, indent=2) + "\n").encode())
    print(digest(matrix))
