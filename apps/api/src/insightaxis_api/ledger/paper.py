"""Report prospective paper outcomes against an earlier, equivalent replay."""

from __future__ import annotations

from typing import Any

import numpy as np

from .risk import BOOTSTRAP_PATHS, BOOTSTRAP_SEED, MIN_TRADES

DRIFT_MIN_TRADES = 30


def replay_reference(trades: list[float]) -> dict[str, Any] | None:
    if len(trades) < MIN_TRADES:
        return None
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    means = [rng.choice(trades, size=(100, len(trades))).mean(axis=1) for _ in range(BOOTSTRAP_PATHS // 100)]
    return {
        "n": len(trades),
        "mean_r": float(np.mean(trades)),
        "mean_r_95": np.percentile(means, [2.5, 97.5]).tolist(),
    }


def paper_report(
    rows: list[dict[str, Any]],
    replay: dict[str, Any] | None,
    *,
    approved_reference: dict[str, Any] | None = None,
) -> dict[str, Any]:
    reference = (
        approved_reference
        if approved_reference is not None
        else replay and replay["summary"]["out"].get("paper_reference")
    )
    ordered = sorted(
        (r for r in rows if r["status"] == "resolved" and r["net_r"] is not None),
        key=lambda r: (r["exit_ts"], r["created_at"], r["verdict_id"]),
    )
    actual = expected = low = high = 1.0
    curve: list[dict[str, Any]] = [{"trade": 0, "paper": 1.0, "expected": 1.0 if reference else None}]
    drift = None
    total_r = 0.0
    for i, row in enumerate(ordered, 1):
        size, net_r = row["gross_risk"], row["net_r"]
        total_r += net_r
        actual *= max(0, 1 + size * net_r)
        if reference:
            lo, hi = reference["mean_r_95"]
            expected *= max(0, 1 + size * reference["mean_r"])
            low *= max(0, 1 + size * lo)
            high *= max(0, 1 + size * hi)
            if drift is None and i >= DRIFT_MIN_TRADES and not lo <= total_r / i <= hi:
                drift = {
                    "trade": i,
                    "mean_r": total_r / i,
                    "direction": "below" if total_r / i < lo else "above",
                }
        curve.append(
            {
                "trade": i,
                "paper": actual,
                "expected": expected if reference else None,
                "low": low if reference else None,
                "high": high if reference else None,
            }
        )
    if len(curve) > 500:
        curve = [curve[int(i)] for i in np.linspace(0, len(curve) - 1, 500)]
    return {
        "replay_id": replay["id"] if replay else None,
        "market": f"{replay['symbol']} · {replay['venue']} · {replay['timeframe']}" if replay else None,
        "reference": reference,
        "resolved": len(ordered),
        "open": sum(row["status"] == "open" for row in rows),
        "mean_r": total_r / len(ordered) if ordered else None,
        "drift": drift,
        "drift_min_trades": DRIFT_MIN_TRADES,
        "curve": curve,
    }
