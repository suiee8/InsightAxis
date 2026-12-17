"""Minute execution shared by all experimental strategies. No orders or live writes."""

import json
from datetime import date

import numpy as np
from confidence_data import replay as recent_replay
from confidence_study import COST, RISK
from expanded_history import METALS, MINUTE, OUT, digest
from expanded_inputs import RECENT, TF, features, inputs, years
from expanded_replay import BENCH, BUNDLE
from numba import njit
from quant_archive import DAY, INTERVALS, epoch

PANELS = OUT / "panels"
(
    ENTRY_TIME,
    END_TIME,
    ENTRY,
    EXIT,
    STOP,
    TARGET,
    GROSS,
    DRAG,
    CARRY,
    NET,
    STRESS,
    REASON,
    AMBIGUOUS,
    GAP,
    UNCERTAIN,
) = range(15)
EXPIRED, STOPPED, HIT, INVALID = range(1, 5)
RULES = ("breakout", "trend", "pullback", "reversal")
SESSION_EXIT = (16 * 60 + 55) * MINUTE


@njit(cache=True)
def fills(
    minutes,
    decision,
    end_at,
    atr,
    sign,
    funding,
    plans,
    checked,
    tick,
    delay,
    chart_step=MINUTE,
):
    """Plans with NaN entry are absent. An empty plan matrix specifies the new ATR structure."""
    n = len(decision)
    out = np.zeros((n, 15))
    quotes = minutes.shape[1] == 13
    bid, ask = (5, 9) if quotes else (1, 1)
    eb = ask if sign > 0 else bid
    xb = bid if sign > 0 else ask
    t = np.ascontiguousarray(minutes[:, 0])
    start = np.searchsorted(t, decision + delay)
    limit = np.searchsorted(t, end_at)
    ft = np.ascontiguousarray(funding[:, 0])
    events = np.searchsorted(ft, decision)
    for i in range(n):
        if len(plans) and np.isnan(plans[i, 0]):
            continue
        j, k = start[i], limit[i]
        if (
            j >= len(t)
            or k >= len(t)
            or t[j] > decision[i] + delay + 4 * MINUTE
            or j >= k
        ):
            continue
        entry = minutes[j, eb]
        invalid = np.nan
        if len(plans):
            ref, stop, target, invalid = (
                plans[i, 0],
                plans[i, 1],
                plans[i, 2],
                plans[i, 3],
            )
            if checked:
                bad = False
                for price in (ref, entry):
                    space = sign * (price - stop)
                    room = sign * (target - price)
                    if (
                        space < 0.5 * atr[i]
                        or space > 5 * atr[i]
                        or room < space
                        or room < 3 * COST * (target + price)
                        or abs(entry - ref) > 0.25 * atr[i]
                    ):
                        bad = True
                if bad:
                    continue
        else:
            risk = max(2.5 * atr[i], 4 * COST * entry)
            stop = entry - sign * risk
            target = entry + sign * 2.5 * risk
            if tick:
                # Round outward, so a stop cannot be tightened by rounding.
                stop = sign * np.floor(sign * stop / tick) * tick
                target = sign * np.ceil(sign * target / tick) * tick
        risk = sign * (entry - stop)
        if min(stop, target, risk, sign * (target - entry)) <= 0:
            continue
        size = min(1 / entry, RISK / (risk + COST * (entry + stop)))
        reason = EXPIRED
        ambiguity = False
        missing = False
        unknown = False
        finish = t[k]
        price = minutes[k, xb]
        for m in range(j, k):
            if m > j and t[m] - t[m - 1] > (15 * MINUTE if quotes else MINUTE):
                missing = True
            o, hi, lo = minutes[m, xb], minutes[m, xb + 1], minutes[m, xb + 2]
            hit_stop = lo <= stop if sign > 0 else hi >= stop
            hit_target = hi >= target if sign > 0 else lo <= target
            if hit_stop or hit_target:
                ambiguity = hit_stop and hit_target
                finish = t[m] + MINUTE
                if hit_stop:
                    reason = STOPPED
                    price = min(stop, o) if sign > 0 else max(stop, o)
                else:
                    reason = HIT
                    price = target
                break
            if (
                not np.isnan(invalid)
                and (t[m] + MINUTE) % chart_step == 0
                and sign * (minutes[m, xb + 3] - invalid) < 0
            ):
                reason = INVALID
                finish = t[m + 1]
                price = minutes[m + 1, xb]
                missing |= finish > t[m] + MINUTE
                break
        if reason == EXPIRED:
            missing |= t[k] - t[k - 1] > (15 * MINUTE if quotes else MINUTE)
        carry = 0.0
        for e in range(events[i], len(funding)):
            stamp, rate, mark = funding[e, 0], funding[e, 1], funding[e, 2]
            if stamp > finish:
                break
            if stamp <= t[j]:
                continue
            flow = -sign * rate * mark * size
            if stamp == finish or (
                reason in (STOPPED, HIT) and stamp > finish - MINUTE
            ):
                unknown |= flow != 0
                flow = min(0.0, flow)
            carry += flow
        gross = sign * (price - entry) * size
        cost = COST * (price + entry) * size
        out[i, ENTRY_TIME] = t[j]
        out[i, END_TIME] = finish
        out[i, ENTRY] = entry
        out[i, EXIT] = price
        out[i, STOP] = stop
        out[i, TARGET] = target
        out[i, GROSS] = gross
        out[i, DRAG] = cost
        out[i, CARRY] = carry
        out[i, NET] = gross - cost + carry
        out[i, STRESS] = gross - 2 * cost + carry
        out[i, REASON] = reason
        out[i, AMBIGUOUS] = ambiguity
        out[i, GAP] = missing
        out[i, UNCERTAIN] = unknown
    return out


def engine_plans(feed, symbol, tf, series):
    if feed == RECENT:
        s = symbol + "T" if symbol in METALS else symbol
        data = recent_replay(s, tf, series[tf], 1)
        for d in data["decisions"]:
            p = d["plan"]
            if p and (p["side"] == "long" or symbol in METALS):
                yield (
                    d["createdAt"],
                    (
                        p["entry"],
                        p["stop"],
                        p["target1"],
                        p["invalidation"],
                        1 if p["side"] == "long" else -1,
                    ),
                )
    elif feed == "binance":
        index = json.loads((BENCH / f"{symbol}-{tf}.json").read_bytes())
        if index["engine"] != digest(BUNDLE.read_bytes()):
            raise ValueError("Historical engine changed")
        for block in index["blocks"]:
            raw = (BENCH / (block["key"] + ".json")).read_bytes()
            if digest(raw) != block["sha256"]:
                raise ValueError("Changed engine decisions")
            for row in json.loads(raw)["proposals"]:
                yield row[0], (*row[1:5], 1)


def settle_engine(minutes, t, atr, events, levels, checked, delay, step, metal):
    out = np.zeros((len(t), 15))
    for sign in (1, -1) if metal else (1,):
        mask = levels[:, 4] == sign
        if mask.any():
            out[mask] = fills(
                minutes,
                t[mask],
                t[mask] + delay + step * 48,
                atr[mask],
                sign,
                events,
                levels[mask],
                checked,
                0.0,
                delay,
                step,
            )
    return out


def panel(feed, symbol, year, tf, minutes, series, events):
    step = INTERVALS[tf]
    rows = series[tf]
    metal = symbol in METALS
    good, x, atr, rules = features(rows, step, metal)
    decision = rows[:, 0].astype(np.int64) + step
    good &= (decision >= epoch(date(year, 1, 1))) & (
        decision < epoch(date(year + 1, 1, 1))
    )
    if feed == RECENT:
        good &= decision >= epoch(date(2026, 11, 25))
    t = decision[good]
    atr = np.ascontiguousarray(atr[good])
    days = t // DAY
    if metal:
        # No rollover assumption on a broker quote. Same trading session throughout.
        end = np.minimum(
            t + {"15m": 8, "1h": 12, "4h": 16}[tf] * 3600000, days * DAY + SESSION_EXIT
        )
        active = (end - t >= 3 * 3600000) & ((days + 3) % 7 < 5)
    else:
        end = t + (72 if tf == "1h" else 30) * step
        active = np.ones(len(t), dtype=bool)
    active &= end <= int(minutes[-1, 0])
    tick = 0.01 if feed == RECENT or not metal else 0.0
    group = {
        "t": t,
        "x": x[good],
        "atr": atr,
        "close": rows[good, 4],
        "rules": rules[good],
        "active": active,
        "ready": end,
        "n_minutes": np.array(
            [
                np.count_nonzero(
                    (minutes[:, 0] >= epoch(date(year, 1, 1)))
                    & (minutes[:, 0] < epoch(date(year + 1, 1, 1)))
                )
            ]
        ),
    }
    for sign in (1, -1) if metal else (1,):
        result = np.zeros((len(t), 15))
        result[active] = fills(
            minutes,
            t[active],
            end[active],
            atr[active],
            sign,
            events,
            np.empty((0, 5)),
            False,
            tick,
            MINUTE,
        )
        if (
            feed == "dukascopy"
            and (result[:, ENTRY_TIME] // DAY != result[:, END_TIME] // DAY).any()
        ):
            raise ValueError("Unpriced overnight metal position")
        group["long" if sign == 1 else "short"] = result
    if feed in ("binance", RECENT):
        plans = dict(engine_plans(feed, symbol, tf, series))
        levels = np.asarray(
            [plans.get(k, (np.nan,) * 5) for k in t], dtype=float
        ).reshape(-1, 5)
        for name, checked, delay in (
            ("engine", False, MINUTE),
            ("checked", True, MINUTE),
            ("delayed", False, step),
        ):
            group[name] = settle_engine(
                minutes, t, atr, events, levels, checked, delay, step, metal
            )
    return group


def create(feed, symbol, selected=None):
    PANELS.mkdir(exist_ok=True, parents=True)
    path = PANELS / f"{feed}-{symbol}.json"
    summary = json.loads(path.read_bytes()) if selected and path.exists() else {}
    for year in years(feed):
        minutes, series, events = inputs(feed, symbol, year)
        for tf in TF if symbol in METALS else TF[1:]:
            if selected and selected != tf:
                continue
            group = panel(feed, symbol, year, tf, minutes, series, events)
            key = f"{feed}-{symbol}-{tf}-{year}"
            dest = PANELS / (key + ".npz")
            np.savez_compressed(dest, **group)
            summary[key] = digest(dest.read_bytes())
            print(
                key,
                len(group["t"]),
                int(group["active"].sum()),
                int((group["long"][:, ENTRY_TIME] > 0).sum()),
                flush=True,
            )
        del minutes, series
    path.write_text(json.dumps(summary, indent=2, sort_keys=True))


if __name__ == "__main__":
    import argparse

    from expanded_history import CRYPTO

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("feed", choices=["binance", "oanda", "dukascopy", RECENT])
    cli.add_argument("--timeframe", choices=TF)
    args = cli.parse_args()
    for symbol in (
        CRYPTO
        if args.feed == "binance"
        else CRYPTO + METALS
        if args.feed == RECENT
        else METALS
    ):
        create(args.feed, symbol, args.timeframe)
