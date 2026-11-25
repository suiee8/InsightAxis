"""Replay of the engine-only verdict: resolve every replayed plan with the live ledger's rules, then report it honestly.

Rules (fixed; nothing here is tuned to the results):

- Decisions come from the web server, which ran the engine-only verdict on each bar's prefix (no model, no lookahead).
- Each plan is resolved with ``resolve_plan``, the same function the live ledger uses (TP/SL/invalidated/expired, the
  stop wins an ambiguous bar, gaps fill at the open, 48-bar horizon).
- Trades do not overlap: after a plan is taken, decisions are skipped until the bar after it ended. A plan still open
  at the end of the data is reported as open and left out of the statistics.
- Fees and slippage are charged on both legs and converted to R:
  ``cost_R = (fee_bps + slippage_bps) / 10_000 * (entry + exit) / |entry - stop|``.
- The most recent 30% of the decision span (by time) is out of sample. In-sample and out-of-sample are reported
  separately and never pooled. Every group with fewer than ``MIN_SAMPLES`` trades says "insufficient data".
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from typing import Any

import numpy as np

from .paper import replay_reference
from .resolve import HORIZON_BARS, resolve_plan
from .risk import bootstrap_risk
from .stats import MIN_SAMPLES, summarize

OOS_FRACTION = 0.3
#: Confidence score bands for the calibration curve.
BANDS = ((0, 20), (20, 40), (40, 60), (60, 80), (80, 101))


def band_of(score: float) -> str:
    for lo, hi in BANDS:
        if lo <= score < hi:
            return f"{lo}-{min(hi, 100)}"
    return "80-100"


def cost_r(entry: float, exit_price: float, stop: float, fee_bps: float, slippage_bps: float) -> float:
    risk = abs(entry - stop)
    return (fee_bps + slippage_bps) / 10_000 * (entry + exit_price) / risk if risk > 0 else 0.0


def resolve_decisions(
    decisions: Sequence[dict[str, Any]],
    *,
    ts: np.ndarray,
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    tf_ms: int,
    fee_bps: float,
    slippage_bps: float,
    horizon_bars: int = HORIZON_BARS,
    oos_fraction: float = OOS_FRACTION,
) -> dict[str, Any]:
    """Returns the non-overlapping trades, decision counts per segment and the split time."""
    ds = sorted(decisions, key=lambda d: int(d["createdAt"]))
    if not ds:
        raise ValueError("no decisions")
    first, last = int(ds[0]["createdAt"]), int(ds[-1]["createdAt"])
    split = first + int((last - first) * (1 - oos_fraction))
    seg = lambda t: "out" if t >= split else "in"  # noqa: E731
    counts: dict[str, dict[str, int]] = {"in": defaultdict(int), "out": defaultdict(int)}
    trades: list[dict[str, Any]] = []
    busy_until = -1  # no new decision may be taken before this time
    open_at_end = 0
    for d in ds:
        t = int(d["createdAt"])
        s = seg(t)
        counts[s]["decisions"] += 1
        counts[s][str(d.get("bias"))] += 1
        plan = d.get("plan")
        if not plan:
            continue
        counts[s]["with_plan"] += 1
        if t < busy_until:
            counts[s]["skipped_overlap"] += 1
            continue
        r = resolve_plan(
            side=plan["side"],
            entry=float(plan["entry"]),
            stop=float(plan["stop"]),
            target1=float(plan["target1"]),
            invalidation=None if plan.get("invalidation") is None else float(plan["invalidation"]),
            created_at=t,
            tf_ms=tf_ms,
            ts=ts,
            o=o,
            h=h,
            low=low,
            c=c,
            horizon_bars=horizon_bars,
        )
        if r.outcome is None:
            open_at_end += 1
            busy_until = 2**62  # it never ended in the data: nothing after it can be taken
            continue
        cost = cost_r(
            float(plan["entry"]),
            float(r.exit_price or plan["entry"]),
            float(plan["stop"]),
            fee_bps,
            slippage_bps,
        )
        trades.append(
            {
                "created_at": t,
                "segment": s,
                "side": plan["side"],
                "entry": float(plan["entry"]),
                "stop": float(plan["stop"]),
                "target1": float(plan["target1"]),
                "outcome": r.outcome,
                "exit_ts": r.exit_ts,
                "exit_price": r.exit_price,
                "r_gross": r.r,
                "cost_r": cost,
                "r": (r.r or 0.0) - cost,
                "ambiguous": r.ambiguous,
                "bars": r.bars_seen,
                "bias": d.get("bias"),
                "confidence": d.get("confidence"),
                "confidence_score": float(d.get("confidenceScore") or 0),
                "band": band_of(float(d.get("confidenceScore") or 0)),
                "setup": d.get("setup") or "none",
                "pattern": d.get("pattern") or "none",
                "wave_type": d.get("waveType") or "none",
            }
        )
        busy_until = int(r.exit_ts or t) + tf_ms  # the next decision may come at the close of the exit bar
    return {
        "trades": trades,
        "counts": {k: dict(v) for k, v in counts.items()},
        "split_at": split,
        "first": first,
        "last": last,
        "open_at_end": open_at_end,
    }


def _group(trades: Sequence[dict[str, Any]], key: str) -> dict[str, Any]:
    groups: dict[str, list[float]] = defaultdict(list)
    for t in trades:
        groups[str(t[key])].append(float(t["r"]))
    return {k: summarize(v) for k, v in sorted(groups.items())}


def _outcomes(trades: Sequence[dict[str, Any]]) -> dict[str, int]:
    out: dict[str, int] = defaultdict(int)
    for t in trades:
        out[t["outcome"]] += 1
    return dict(out)


def summarize_run(res: dict[str, Any]) -> dict[str, Any]:
    """Statistics per segment. In-sample and out-of-sample are never pooled."""
    out: dict[str, Any] = {
        "min_samples": MIN_SAMPLES,
        "split_at": res["split_at"],
        "first": res["first"],
        "last": res["last"],
        "open_at_end": res["open_at_end"],
    }
    for s in ("in", "out"):
        tr = [t for t in res["trades"] if t["segment"] == s]
        net_rs = [float(t["r"]) for t in tr]
        out[s] = {
            "decisions": res["counts"].get(s, {}),
            "trades": len(tr),
            "outcomes": _outcomes(tr),
            "ambiguous": sum(1 for t in tr if t["ambiguous"]),
            "mean_cost_r": float(np.mean([t["cost_r"] for t in tr])) if tr else None,
            "overall": summarize(net_rs),
            "risk_simulation": bootstrap_risk(net_rs),
            "paper_reference": replay_reference(net_rs) if s == "out" else None,
            "by_setup": _group(tr, "setup"),
            "by_pattern": _group(tr, "pattern"),
            "by_wave_type": _group(tr, "wave_type"),
            "by_side": _group(tr, "side"),
            "by_band": _group(tr, "band"),
        }
    return out
