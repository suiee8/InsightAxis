"""Attribute the original engine's net change to price, execution and funding."""

import csv
import json
import math
from pathlib import Path

from confidence_data import OUT
from confidence_report import results
from confidence_study import COST
from insightaxis_api.ledger.risk import FEE_BPS, SLIPPAGE_BPS


def cost_sensitivity(fills):
    """Keep fills and fractions of equity fixed. Recompound each hypothetical rate."""
    terms = [(f["gross"] + f["carry"], f["cost"] / (COST * 10000)) for f in fills]
    if any(notional <= 0 for _, notional in terms):
        raise ValueError("Nonpositive turnover")

    def net(bp):
        return 100 * (
            math.prod(max(0.0, 1 + gain - bp * drag) for gain, drag in terms) - 1
        )

    breakeven = None
    if terms and net(0) >= 0:
        lo, hi = 0.0, 12.0
        while net(hi) > 0:
            hi *= 2
        for _ in range(52):
            m = (hi + lo) / 2
            if net(m) > 0:
                lo = m
            else:
                hi = m
        breakeven = lo
    return {
        "breakeven_bp_per_side_compounded": breakeven,
        **{f"net_{bp}bp_pct": net(bp) for bp in (0, 2, 4, 6, 8, 12, 24)},
    }


def attribute(fills):
    price = fees = slip = carry = turnover = 0.0
    wealth = 1.0
    blocked = flipped = hit_loss = stop = expiry = invalid = 0
    for f in fills:
        p = f["plan"]
        entry, target = f["entry"], p["target1"]
        blocked += int(abs(entry - target) <= COST * (entry + target))
        turned = f["cost"] / COST * wealth
        turnover += turned
        price += wealth * f["gross"]
        fees += turned * FEE_BPS / 10000
        slip += turned * SLIPPAGE_BPS / 10000
        carry += wealth * f["carry"]
        if f["net"] < 0:
            flipped += int(f["gross"] >= 0)
            hit_loss += int(f["exit"] == "tp")
            stop += int(f["exit"] == "sl")
            expiry += int(f["exit"] == "expired")
            invalid += int(f["exit"] == "invalidated")
        wealth *= 1 + f["net"]
    if not math.isclose(price - fees - slip + carry, wealth - 1, abs_tol=1e-12):
        raise ValueError("Attribution mismatch")
    return {
        "trades": len(fills),
        "gross_contribution_pct": 100 * price,
        "fee_contribution_pct": -100 * fees,
        "slippage_contribution_pct": -100 * slip,
        "funding_contribution_pct": 100 * carry,
        "net_pct": 100 * (wealth - 1),
        "turnover_equity": turnover,
        "breakeven_bp_per_side_fixed_units": 10000 * (price + carry) / turnover
        if turnover
        else None,
        "target_inside_roundtrip": blocked,
        "cost_or_funding_flips": flipped,
        "negative_target_hits": hit_loss,
        "losing_stops": stop,
        "losing_expiries": expiry,
        "losing_invalidations": invalid,
        **cost_sensitivity(fills),
    }


def main():
    records = []
    cache = {}
    for r in results():
        if r["policy"] != "engine":
            continue
        name, horizon = r["sample"], r["max_bars"]
        path = OUT / f"{name}-{horizon}-trades.json"
        if path not in cache:
            cache[path] = json.loads(path.read_bytes())
        fills = cache[path][r["symbol"] + "/" + r["timeframe"]]["engine"]
        summary = attribute(fills)
        if not math.isclose(r["net_pct"], summary["net_pct"], abs_tol=1e-10):
            raise ValueError("Different compounded return")
        if not math.isclose(
            r["net_pct"], summary["net_12bp_pct"], abs_tol=1e-9
        ) or not math.isclose(
            r["double_cost_pct"], summary["net_24bp_pct"], abs_tol=1e-9
        ):
            raise ValueError("Execution cost scenarios differ from the replay")
        records.append(
            {k: r[k] for k in ("sample", "symbol", "timeframe", "max_bars")} | summary
        )
    with Path("docs/cost-attribution.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(records)
    print("Checked", len(records), "baseline cases")


if __name__ == "__main__":
    main()
