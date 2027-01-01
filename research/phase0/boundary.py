"""UTC minute offsets. The retrospective screen is for reconciliation only."""
import numpy as np
from candles import active
from signals import make

LEAD, HISTORY, HORIZON = 60, 720, 60


def available(own, target):
    stop = np.asarray(target) - LEAD
    if np.any(stop < HISTORY) or np.any(stop > len(own)):
        raise ValueError("History outside input")
    # Never test the gap or the outcome for today's decision.
    bad = np.r_[0, np.cumsum(~active(own[:stop.max()]))]
    return bad[stop] == bad[stop-HISTORY]


def features(own, peer, target):
    stop = np.asarray(target) - LEAD
    if np.any(stop < HISTORY) or np.any(stop > min(len(own),len(peer))):
        raise ValueError("History outside input")
    idx = stop[:, None] + np.arange(-HISTORY, 0)
    return make(own[idx], peer[idx])


def outcomes(own, target):
    """For settlement and retrospective diagnostics only. Keep unknowns explicit."""
    a, b = own[target, 0], own[target+59, 3]
    bad = np.r_[0, np.cumsum(~active(own))]
    gap = bad[target] != bad[target-LEAD]
    inside = bad[target+60] != bad[target]
    valid = np.isfinite(a) & np.isfinite(b) & (a>0) & (b>0)
    return np.where(valid, np.log(b/a), np.nan), gap, inside
