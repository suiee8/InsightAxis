"""Research feedback from observed forward candle paths."""

from __future__ import annotations

from typing import Any

from ..store import Bars
from .replay import cost_r
from .resolve import Resolution
from .risk import FEE_BPS, SLIPPAGE_BPS
from .stats import MIN_SAMPLES

REVIEW_VERSION = "forward-review-v1"


def review_path(row: dict[str, Any], bars: Bars, resolution: Resolution) -> dict[str, Any]:
    seen = resolution.bars_seen
    if not seen:
        return {}
    entry = row["entry"]
    risk = abs(entry - row["stop"])
    sign = 1 if row["side"] == "long" else -1
    last = seen - 1
    prices = [float(bars.o[last])]
    if resolution.outcome in (None, "expired", "invalidated"):
        prices.extend((float(bars.h[last]), float(bars.l[last])))
    elif resolution.exit_price is not None:
        prices.append(resolution.exit_price)
    if last:
        prices.extend((float(bars.h[:last].max()), float(bars.l[:last].min())))
    excursions = [sign * (price - entry) / risk for price in prices]
    result = {
        "mfe_r": max(0.0, *excursions),
        "mae_r": min(0.0, *excursions),
        "observed_bar_at": int(bars.ts[last]),
        "observed_close": float(bars.c[last]),
    }
    if resolution.exit_price is None or resolution.r is None:
        return result
    reason = resolution.outcome
    if resolution.ambiguous:
        reason = "stop_target_same_candle"
    elif reason == "sl" and resolution.exit_price != row["stop"]:
        reason = "stop_gap"
    return result | {
        "review_reason": reason,
        "review_version": REVIEW_VERSION,
        "review_net_r": resolution.r - cost_r(entry, resolution.exit_price, row["stop"], FEE_BPS, SLIPPAGE_BPS),
    }


def cohort_review(rows: list[dict[str, Any]], created_at: int, tf_ms: int) -> dict[str, Any]:
    # Take the most recent non-overlapping examples, then compare two successive windows.
    recent: list[float] = []
    before = created_at
    for row in rows:
        if row["exit_ts"] + tf_ms > before or row["resolved_at"] > created_at:
            continue
        recent.append(row["review_net_r"])
        before = row["created_at"]
        if len(recent) == 2 * MIN_SAMPLES:
            break
    base = {"version": REVIEW_VERSION, "sampleCount": len(recent), "needed": 2 * MIN_SAMPLES}
    if len(recent) < 2 * MIN_SAMPLES:
        return base | {"status": "collecting"}
    earlier = sum(recent[MIN_SAMPLES:]) / MIN_SAMPLES
    later = sum(recent[:MIN_SAMPLES]) / MIN_SAMPLES
    return base | {
        "status": "caution" if earlier < 0 and later < 0 else "observing",
        "earlierMeanR": earlier,
        "laterMeanR": later,
    }
