"""Check Analyze responses against the isolated replay export and save a compact audit."""

import json
import sys
from pathlib import Path

from export_replay_support import OUTPUT, digest


def audit(lines):
    table = json.loads(OUTPUT.read_bytes())
    scopes = {}
    totals = None
    for line in lines:
        if line.startswith('{"runs":'):
            totals = json.loads(line)
        if not line.startswith("SUPPORT "):
            continue
        row = json.loads(line.removeprefix("SUPPORT "))
        key = row["symbol"].split("/")[0] + "USDT/" + row["tf"]
        if (
            key in scopes
            or row["report"] != digest(table)
            or row["ids"] != [x["trial"] for x in table[key]]
        ):
            raise ValueError("Replay and Analyze identities differ")
        reasons = row["reasons"]
        if not reasons or not all(
            "Calibrated evidence unavailable" in r and "No qualified paired replay" in r
            for r in reasons
        ):
            raise ValueError("Expected disabled policy")
        scopes[key] = {
            "last_open_ms": row["asOf"],
            "chart_bars": row["bars"],
            "volatility_floor_atr": row["volatilityFloorATR"],
            "grid_candidates": row["tested"],
            "price_and_cost_passes": row["feasible"],
            "previews": len(reasons),
            "inside_volatility_floor": sum(
                "Stop inside forecast distance" in r for r in reasons
            ),
            "cost_rejections": sum("Costs above 25%" in r for r in reasons),
        }
    if (
        not totals
        or totals["runs"] != 44
        or totals["candidates"] != 104
        or set(scopes) != set(table)
    ):
        raise ValueError("Incomplete matrix")
    return {"support": digest(table), "totals": totals, "scopes": scopes}


if __name__ == "__main__":
    lines = Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()
    if lines[-1] != "exit=0":
        raise ValueError("Browser checks incomplete")
    Path("docs/analyze-audit.json").write_bytes(
        (json.dumps(audit(lines), indent=2, sort_keys=True) + "\n").encode()
    )
