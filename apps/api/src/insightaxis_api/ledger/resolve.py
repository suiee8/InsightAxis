"""Auto-resolution of a verdict's trade plan from the bars that came after it.

Rules (all deterministic, closed bars only, no lookahead):

- The plan enters at its entry price when the verdict was made. Only bars that OPEN after the verdict count, so a
  bar that was already forming when the verdict was written can never decide it.
- Per bar, in order: stop hit (low <= stop for a long, high >= stop for a short), first target hit, then a CLOSE
  beyond the Elliott Wave invalidation level.
- A stop and a target in the same bar cannot be ordered from bar data. The stop wins and the row is flagged
  ``ambiguous``. That is the conservative choice.
- A stop that the bar gaps through fills at the open. A target fills at the target price.
- ``expired``: no result after ``horizon_bars`` bars. The exit is the close of the last of them.
- R is the profit divided by the risk (entry to stop). A target hit is worth the plan's reward to risk.
- Fewer bars than the horizon and no result: still ``open``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

HORIZON_BARS = 48
Outcome = Literal["tp", "sl", "invalidated", "expired"]


@dataclass(frozen=True)
class Resolution:
    outcome: Outcome | None
    exit_price: float | None = None
    exit_ts: int | None = None
    r: float | None = None
    ambiguous: bool = False
    bars_seen: int = 0


def first_bar_open(created_at: int, tf_ms: int) -> int:
    """Open time of the first bar that starts at or after ``created_at``."""
    return -(-created_at // tf_ms) * tf_ms


def resolve_plan(
    *,
    side: Literal["long", "short"],
    entry: float,
    stop: float,
    target1: float,
    invalidation: float | None,
    created_at: int,
    tf_ms: int,
    ts: np.ndarray,
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    horizon_bars: int = HORIZON_BARS,
) -> Resolution:
    risk = abs(entry - stop)
    if not (risk > 0) or not np.isfinite(risk):
        raise ValueError("a plan needs a stop away from its entry")
    long = side == "long"
    if (long and not (stop < entry < target1)) or (not long and not (target1 < entry < stop)):
        raise ValueError("the stop and target must be on opposite sides of the entry")
    start = first_bar_open(created_at, tf_ms)
    seen = 0

    def r_of(exit_price: float) -> float:
        return ((exit_price - entry) if long else (entry - exit_price)) / risk

    for i in range(len(ts)):
        if int(ts[i]) < start:
            continue
        if seen >= horizon_bars:
            break
        seen += 1
        stop_hit = bool(low[i] <= stop) if long else bool(h[i] >= stop)
        tp_hit = bool(h[i] >= target1) if long else bool(low[i] <= target1)
        t = int(ts[i])
        if stop_hit:
            gap = float(min(stop, o[i])) if long else float(max(stop, o[i]))
            return Resolution("sl", gap, t, r_of(gap), ambiguous=tp_hit, bars_seen=seen)
        if tp_hit:
            return Resolution("tp", float(target1), t, r_of(target1), bars_seen=seen)
        if invalidation is not None and ((c[i] < invalidation) if long else (c[i] > invalidation)):
            return Resolution("invalidated", float(c[i]), t, r_of(float(c[i])), bars_seen=seen)
        if seen == horizon_bars:
            return Resolution("expired", float(c[i]), t, r_of(float(c[i])), bars_seen=seen)
    return Resolution(None, bars_seen=seen)
