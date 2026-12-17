"""Check cashflows against the saved fills and export the complete study table."""

import csv
import json
import math
from collections import Counter

from confidence_data import ENGINE, INTERVALS, OUT, digest
from confidence_study import COST, NAMES, RISK


def calibration(trades):
    """Score the model on the fills of each policy, including the unfiltered engine."""
    pairs = [
        (r["probability"], int(r["exit"] == "tp"))
        for r in trades
        if not r["ambiguous"] and not r["uncertain"] and r["probability"] is not None
    ]
    n = len(pairs)
    if any(not 0 <= p <= 1 for p, _ in pairs):
        raise ValueError("Invalid target probability")
    return {
        "scored_fills": n,
        "predicted_target_pct": 100 * sum(p for p, _ in pairs) / n if n else None,
        "observed_target_pct": 100 * sum(y for _, y in pairs) / n if n else None,
        "target_brier": sum((p - y) ** 2 for p, y in pairs) / n if n else None,
    }


def verify_fills(trades, tf, summary):
    wealth = 1.0
    stress = 1.0
    previous = 0
    for r in trades:
        entry, stop = r["entry"], r["plan"]["stop"]
        sign = 1 if r["plan"]["side"] == "long" else -1
        size = min(1 / entry, RISK / (abs(entry - stop) + COST * (entry + stop)))
        delta = size * sign * (r["price"] - entry) + r["carry"]
        cost = size * COST * (entry + r["price"])
        if (
            not previous <= r["decision"] < r["start"] < r["end"]
            or r["start"] - r["decision"] != INTERVALS[tf]
            or not math.isclose(delta - cost, r["net"], abs_tol=1e-13)
            or not math.isclose(delta - 2 * cost, r["stress"], abs_tol=1e-13)
        ):
            raise ValueError("Invalid fill or cost")
        wealth *= 1 + delta - cost
        stress *= 1 + delta - 2 * cost
        previous = r["end"]
    if (
        len(trades) != summary["trades"]
        or abs(100 * (wealth - 1) - summary["net_pct"]) > 1e-8
        or abs(100 * (stress - 1) - summary["double_cost_pct"]) > 1e-8
    ):
        raise ValueError("Incorrect performance summary")


def results():
    for name in ("metals", "crypto", "earlier"):
        data = json.loads((OUT / f"{name}.json").read_bytes())
        if data["bundle_sha256"] != digest(ENGINE.read_bytes()):
            raise ValueError("Different engine build")
        for h, study in data["results"].items():
            blob = (OUT / f"{name}-{h}-trades.json").read_bytes()
            if digest(blob) != study["trades_sha256"]:
                raise ValueError("Changed trade record")
            records = json.loads(blob)
            for scope, stats in study["windows"].items():
                symbol, tf = scope.split("/")
                for mode in NAMES:
                    summary = stats[mode].copy()
                    verify_fills(records[scope][mode], tf, summary)
                    loss = Counter(summary.pop("loss_reasons"))
                    yield {
                        "sample": name,
                        "symbol": symbol,
                        "timeframe": tf,
                        "max_bars": h,
                        "policy": mode,
                        "proposals": stats["plans"],
                        **summary,
                        "stop_losses": loss["sl"],
                        "expired_losses": loss["expired"],
                        "invalidation_losses": loss["invalidated"],
                        "cost_losses": loss["costs_or_funding"],
                        **calibration(records[scope][mode]),
                    }


if __name__ == "__main__":
    rows = list(results())
    with (OUT / "results.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    print("Verified", len(rows), "policy comparisons")
