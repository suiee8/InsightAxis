"""Reconstruct entries and first exits from source minutes independently of fills()."""

import json

import numpy as np
from expanded_audit import close, read_log
from expanded_execution import EXPIRED, HIT, INVALID, STOPPED, engine_plans
from expanded_history import CRYPTO, METALS, MINUTE
from expanded_inputs import RECENT, TF, inputs
from expanded_models import TEST_YEARS, read_panel
from expanded_scores import ENGINE, STUDY
from quant_archive import INTERVALS


def verify_path(r, minutes, t, delay, due, step, invalid=None):
    """Inspect the whole observed path through the reported exit, including its entry bar."""
    side = r["sign"]
    quote = minutes.shape[1] == 13
    entry_col, exit_col = ((9, 5) if side == 1 else (5, 9)) if quote else (1, 1)
    earliest = r["decision"] + delay
    first, after, timeout = np.searchsorted(t, [earliest, r["end"], due])
    if (
        first >= len(t)
        or t[first] != r["start"]
        or t[first] > earliest + 4 * MINUTE
        or not first < after <= timeout
        or timeout >= len(t)
    ):
        raise ValueError("Missed entry, bad latency or late exit")
    close(minutes[first, entry_col], r["entry"])
    bars = minutes[first:after, exit_col : exit_col + 4]
    stamps = t[first:after]
    high, low = bars[:, 1], bars[:, 2]
    sl = low <= r["stop"] if side == 1 else high >= r["stop"]
    tp = high >= r["target"] if side == 1 else low <= r["target"]
    crossed = np.flatnonzero(sl | tp)
    invalidated = []
    if invalid is not None:
        invalidated = np.flatnonzero(
            ((stamps + MINUTE) % step == 0) & (side * (bars[:, 3] - invalid) < 0)
        )
    if len(crossed) and (not len(invalidated) or crossed[0] <= invalidated[0]):
        k = crossed[0]
        end = stamps[k] + MINUTE
        if sl[k]:
            reason = STOPPED
            price = side * min(side * r["stop"], side * bars[k, 0])
        else:
            reason = HIT
            price = r["target"]
        ambiguous = sl[k] and tp[k]
        last = first + k
    else:
        reason = INVALID if len(invalidated) else EXPIRED
        last = first + invalidated[0] + 1 if len(invalidated) else timeout
        end = t[last]
        price = minutes[last, exit_col]
        ambiguous = False
    gap = np.any(np.diff(t[first : last + 1]) > (15 if quote else 1) * MINUTE)
    if (
        end != r["end"]
        or reason != r["reason"]
        or ambiguous != r["ambiguous"]
        or gap != r["gap"]
    ):
        raise ValueError(f"Exit order, time or quality mismatch at {r['decision']}")
    close(price, r["exit"])


def check_market(s):
    frames = TF if s in METALS else TF[1:]
    logs = {tf: read_log(s, tf) for tf in frames}
    counts = {}
    for year in TEST_YEARS:
        feed = RECENT if year == 2026 else "dukascopy" if s in METALS else "binance"
        minutes, series, _ = inputs(feed, s, year)
        t = np.ascontiguousarray(minutes[:, 0], dtype=np.int64)
        for tf in frames:
            key = f"{s}-{tf}-{year}"
            counts[key] = 0
            step = INTERVALS[tf]
            panel, _ = read_panel(feed, s, tf, year, ["t", "active", "ready"])
            due_at = dict(
                zip(
                    panel["t"][panel["active"]],
                    panel["ready"][panel["active"]],
                    strict=True,
                )
            )
            levels = (
                dict(engine_plans(feed, s, tf, series)) if feed != "dukascopy" else {}
            )
            for name, rows in logs[tf][year].items():
                for row in rows:
                    decision = row["decision"]
                    delay = step if name == "delayed" else MINUTE
                    if name in ENGINE:
                        _, stop, target, invalid, side = levels[decision]
                        close(stop, row["stop"])
                        close(target, row["target"])
                        close(side, row["sign"])
                        due = decision + delay + 48 * step
                    else:
                        invalid = None
                        due = due_at[decision]
                    verify_path(row, minutes, t, delay, due, step, invalid)
                    counts[key] += 1
        del minutes, series
        print(s, year, sum(counts.values()), flush=True)
    return counts


if __name__ == "__main__":
    proof = {}
    for symbol in CRYPTO + METALS:
        proof.update(check_market(symbol))
    total = json.loads((STUDY / "audit.json").read_bytes())["positions"]
    if sum(proof.values()) != total:
        raise ValueError("Fill coverage differs from cashflow coverage")
    (STUDY / "paths.json").write_text(json.dumps(proof, indent=2))
    print("Verified", total, "execution paths")
