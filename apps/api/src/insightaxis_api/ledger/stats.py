"""Calibration and comparison statistics over resolved ledger rows.

Nothing is shown as a rate below ``MIN_SAMPLES`` resolved verdicts: the group is labelled "insufficient data" and
carries only its count. "Strong" needs much more (see ``strong_gate``).
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Iterable, Sequence
from typing import Any

MIN_SAMPLES = 30
#: A bucket must have this many resolved verdicts before "Strong" can be considered.
MIN_PROVEN = 100
Z95 = 1.959964

LEVELS = ("low", "medium", "high")


def wilson(k: int, n: int, z: float = Z95) -> tuple[float, float]:
    """Wilson score interval for a proportion. (0, 1) when n is 0."""
    if n <= 0:
        return 0.0, 1.0
    p = k / n
    d = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, centre - half), min(1.0, centre + half)


def summarize(rs: Sequence[float], *, min_samples: int = MIN_SAMPLES) -> dict[str, Any]:
    """Win rate and expectancy of a list of realized R values. Rates are withheld below ``min_samples``."""
    n = len(rs)
    if n < min_samples:
        return {"n": n, "status": "insufficient data", "needed": min_samples}
    wins = sum(1 for r in rs if r > 0)
    mean = sum(rs) / n
    sd = math.sqrt(sum((r - mean) ** 2 for r in rs) / (n - 1)) if n > 1 else 0.0
    lo, hi = wilson(wins, n)
    return {
        "n": n,
        "status": "ok",
        "wins": wins,
        "win_rate": wins / n,
        "win_rate_ci": [lo, hi],
        "mean_r": mean,
        "mean_r_lcb": mean - Z95 * sd / math.sqrt(n),
        "sd_r": sd,
    }


def resolved_r(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [r for r in rows if r["status"] == "resolved" and r["r"] is not None]


def calibration(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Realized results per rule-based confidence level, and whether "Strong" is unlocked."""
    done = resolved_r(rows)
    buckets: dict[str, dict[str, Any]] = {}
    for level in LEVELS:
        buckets[level] = summarize([float(r["r"]) for r in done if r["confidence"] == level])
    return {
        "min_samples": MIN_SAMPLES,
        "resolved": len(done),
        "open": sum(1 for r in rows if r["status"] == "open"),
        "buckets": buckets,
        "strong_gate": strong_gate(buckets),
        "curve": curve(rows),
    }


def strong_gate(buckets: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """
    "Strong" is a display tier above rule-based "high". It stays locked until the ledger shows, with enough samples,
    that high-confidence verdicts really do better than medium ones and make money after the realized R:

    - at least ``MIN_PROVEN`` resolved high-confidence verdicts and ``MIN_SAMPLES`` medium ones;
    - the lower end of the high win-rate interval is above the medium win rate;
    - the lower bound of the high mean R (95%) is above zero.
    """
    hi, med = buckets["high"], buckets["medium"]
    need: list[str] = []
    if hi["n"] < MIN_PROVEN:
        need.append(
            f"{MIN_PROVEN - hi['n']} more resolved high-confidence verdicts (have {hi['n']} of {MIN_PROVEN})"
        )
    if med["n"] < MIN_SAMPLES:
        need.append(
            f"{MIN_SAMPLES - med['n']} more resolved medium-confidence verdicts to compare against (have {med['n']} of {MIN_SAMPLES})"
        )
    if need:
        return {"open": False, "reason": "insufficient data: " + "; ".join(need), "min_proven": MIN_PROVEN}
    if hi["win_rate_ci"][0] <= med["win_rate"]:
        return {
            "open": False,
            "reason": "high-confidence win rate is not proven to beat medium",
            "min_proven": MIN_PROVEN,
        }
    if hi["mean_r_lcb"] <= 0:
        return {
            "open": False,
            "reason": "high-confidence expectancy is not proven above zero",
            "min_proven": MIN_PROVEN,
        }
    return {
        "open": True,
        "reason": "high-confidence verdicts beat medium and show positive expectancy",
        "min_proven": MIN_PROVEN,
    }


def comparison(rows: Sequence[dict[str, Any]], verdicts: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """One line per provider and model (plus engine-only): outcomes from the ledger, reliability from the attempts."""
    groups: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {
            "verdicts": 0,
            "with_plan": 0,
            "calls": 0,
            "call_failures": 0,
            "validation_failures": 0,
            "retried": 0,
            "ms": [],
        }
    )

    def key_of(label: str | None, model: str | None) -> tuple[str, str]:
        return (label, model or "") if label else ("Engine only", "")

    for v in verdicts:
        prov = v.get("provider") or {}
        g = groups[key_of(prov.get("label"), prov.get("model"))]
        g["verdicts"] += 1
        g["with_plan"] += 1 if v.get("plan") else 0
        g["retried"] += 1 if (v.get("validation") or {}).get("retried") else 0
        attempts = v.get("attempts") or []
        for a in attempts:
            ag = groups[key_of(a.get("provider"), a.get("model"))]
            ag["calls"] += 1
            if not a.get("ok"):
                ag["call_failures"] += 1
            if a.get("ms") is not None:
                ag["ms"].append(a["ms"])
        if v.get("source") == "engine" and attempts and attempts[-1].get("ok"):
            # The call worked but the text failed validation twice: the failure belongs to that model.
            last = attempts[-1]
            groups[key_of(last.get("provider"), last.get("model"))]["validation_failures"] += 1
    by_verdict = {r["verdict_id"]: r for r in rows}
    rs: dict[tuple[str, str], list[float]] = defaultdict(list)
    for v in verdicts:
        row = by_verdict.get(v["id"])
        if row and row["status"] == "resolved" and row["r"] is not None:
            prov = v.get("provider") or {}
            rs[key_of(prov.get("label"), prov.get("model"))].append(float(row["r"]))
    out = []
    for (label, model), g in sorted(groups.items()):
        ms = g.pop("ms")
        out.append(
            {
                "provider": label,
                "model": model,
                **g,
                "mean_ms": round(sum(ms) / len(ms)) if ms else None,
                "outcomes": summarize(rs.get((label, model), [])),
            }
        )
    return out


BREAKDOWNS = ("asset", "timeframe", "setup", "pattern", "wave_type", "provider", "band", "side")
CURVE_BANDS = ((0, 20), (20, 40), (40, 60), (60, 80), (80, 101))


def score_band(score: float | None) -> str:
    if score is None:
        return "unscored"
    for lo, hi in CURVE_BANDS:
        if lo <= score < hi:
            return f"{lo}-{min(hi, 100)}"
    return "80-100"


def _key(row: dict[str, Any], by: str) -> str:
    if by == "asset":
        return f"{row['symbol']} · {row['venue']}"
    if by == "provider":
        return f"{row['provider_label']} · {row['model']}" if row.get("provider_label") else "Engine only"
    if by == "band":
        return score_band(row.get("confidence_score"))
    return str(row.get(by) or "none")


def breakdown(rows: Sequence[dict[str, Any]], by: str) -> dict[str, Any]:
    """Resolved live verdicts grouped by one dimension. Groups under MIN_SAMPLES say "insufficient data"."""
    if by not in BREAKDOWNS:
        raise ValueError(f"by must be one of {BREAKDOWNS}")
    groups: dict[str, list[float]] = defaultdict(list)
    for r in resolved_r(rows):
        groups[_key(r, by)].append(float(r["r"]))
    return {
        "by": by,
        "min_samples": MIN_SAMPLES,
        "groups": {k: summarize(v) for k, v in sorted(groups.items())},
    }


def curve(rows: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Win rate and mean R per confidence-score band. The score is a relative weight, so this shows whether higher
    scores win more often; it is not a check that "70" wins 70% of the time."""
    done = resolved_r(rows)
    out = []
    for lo, hi in CURVE_BANDS:
        name = f"{lo}-{min(hi, 100)}"
        rs = [
            float(r["r"])
            for r in done
            if r.get("confidence_score") is not None and lo <= float(r["confidence_score"]) < hi
        ]
        out.append({"band": name, **summarize(rs)})
    return out
