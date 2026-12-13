"""Check the frozen local replay and publish aggregate evidence without importing a live pointer."""

import json
from pathlib import Path

from stop_replay import OUT, SCOPE, digest, fingerprint, load, summarize

FAMILY = "885150f8d892e18203be6b8ac9bdd1529e268f13afe2f9ea04370fb77b1a2bc5"


def audit():
    family = json.loads((OUT / f"family-{FAMILY}.json").read_bytes())
    if fingerprint(family) != FAMILY or any(
        digest(Path(p).read_bytes()) != h for p, h in family["code"].items()
    ):
        raise ValueError("family or code changed")
    for name, meta in family["inputs"].items():
        if load(name)[0] != meta:
            raise ValueError("input changed")
    summary = json.loads((OUT / "summary.json").read_bytes())
    if [(s["symbol"], s["start"], s["timeframe"]) for s, _ in summary] != SCOPE:
        raise ValueError("incomplete scope")
    for s, r in summary:
        if (
            s["family"] != FAMILY
            or fingerprint(s) != r["trial"]
            or r["status"] != "disabled"
        ):
            raise ValueError("unregistered output")
        rows = json.loads((OUT / (r["trial"] + ".json")).read_bytes())
        if len(rows) != r["n"] or fingerprint(rows) != r["rows"]:
            raise ValueError("row digest")
        previous = 0
        for row in rows:
            t = row["decision_at"]
            if not (
                previous <= t
                and row["first_input_at"] <= row["available_at"] <= t < row["label_available_at"] <= s["boundaries"][row["fold"] + 1]
            ):
                raise ValueError("timing")
            if row["arms"][2]["acted"]:
                raise ValueError("unapproved action")
            previous = row["label_available_at"]
        for i, arm in enumerate(("diagnostic", "gated"), 1):
            if summarize(rows, i, s["boundaries"][0]) != r[arm]:
                raise ValueError("paired result mismatch")
        x = [row["arms"][0].get("cost_r", 0) for row in rows]
        print(
            s["symbol"],
            s["timeframe"],
            r["n"],
            r["diagnostic"]["acted"],
            "max reference cost",
            round(max(x), 3),
        )
    dest = Path("docs/stop-replay-results.json")
    dest.write_bytes(
        (
            json.dumps(
                {"family": family, "trials": summary},
                indent=2,
                sort_keys=True,
                allow_nan=False,
            )
            + "\n"
        ).encode()
    )


if __name__ == "__main__":
    audit()
