"""Price correction replay. No live activation, refitting or modification of frozen registrations."""

import json
import math
from collections import Counter
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import numpy as np
from insightaxis_api import record_json
import talib
from audit_stop_replay import FAMILY
from insightaxis_api.ledger.perp_models import settle
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe
from ma1_barriers import funding
from price_decisions import CACHE, decisions, segments
from quant_archive import aggregate
from stop_replay import (
    DENY,
    END,
    MS,
    OUT,
    SCOPE,
    STEP,
    SYMBOLS,
    digest,
    epoch_ms,
    fingerprint,
    sigma,
    summarize,
    volatility_plan,
)

TF = ("5m", "15m", "1h", "4h", "1d")
RUNS = [(s, str(DENY[1]), tf) for s in SYMBOLS for tf in TF] + SCOPE[4:]
TICKS = {s: "0.1" if s == "BTCUSDT" else "0.01" for s in SYMBOLS}
FEE = Decimal("0.0012")


def number(x):
    return Decimal(str(x))


def checks(plan, fill, atr, vol, tick):
    """All reasons, in deterministic priority order. Reference has no EWMA input."""
    side = 1 if plan["side"] == "long" else -1
    entry, stop, target = map(number, (fill, plan["stop"], plan["target1"]))
    if not all(x.is_finite() and x > 0 for x in (entry, stop, target, number(atr))):
        return ["invalid_price"]
    risk = side * (entry - stop)
    room = side * (target - entry)
    errors = []
    if entry % number(tick):
        errors.append("off_grid_open")
    if risk < number(tick):
        errors.append("stop_under_one_tick")
    if room < number(tick):
        errors.append("target_under_one_tick")
    if risk < number(atr) / 2:
        errors.append("below_half_atr")
    if vol is not None and risk < entry * number(vol):
        errors.append("below_volatility_floor")
    if risk > 5 * number(atr):
        errors.append("above_five_atr")
    if room < risk:
        errors.append("reward_below_risk")
    if FEE * (entry + target) * 4 > room:
        errors.append("cost_above_quarter")
    return errors


def priced(plan, fill, atr, vol, tick):
    if plan is None:
        return None, ["no_proposal"]
    # A rounded price must never rescue a gap through the original barrier.
    normalized = plan.copy()
    for key in ("stop", "target1"):
        normalized[key] = float(
            number(plan[key]).quantize(number(tick), rounding=ROUND_HALF_UP)
        )
    failures = []
    for phase, entry in (("decision", plan["entry"]), ("open", fill)):
        for p in (plan, normalized):
            failures.extend(
                phase + "." + err for err in checks(p, entry, atr, vol, tick)
            )
    if failures:
        return None, list(dict.fromkeys(failures))
    return normalized, []


def old_reasons(plan, fill):
    if not plan:
        return []
    direction = 1 if plan["side"] == "long" else -1
    room = direction * (plan["target1"] - fill)
    risk = direction * (fill - plan["stop"])
    if risk <= 0 or room <= 0:
        return ["invalid_fill"]
    tests = {
        "reward_below_risk": room < risk,
        "cost_above_quarter": 0.0012 * (fill + plan["target1"]) / room > 0.25,
        "below_half_atr": risk < 0.5 * plan["atr"],
        "below_volatility_floor": risk < fill * plan["sigma"],
        "above_five_atr": risk > 5 * plan["atr"],
    }
    return [k for k, v in tests.items() if v]


def build_specs():
    prior = json.loads((OUT / f"family-{FAMILY}.json").read_bytes())
    if fingerprint(prior) != FAMILY or any(
        digest(Path(p).read_bytes()) != h for p, h in prior["code"].items()
    ):
        raise ValueError("frozen identity")
    family = {
        "parent": FAMILY,
        "protocol": "2026-12-13 owner-approved price correction only",
        "code": {
            p.name: digest(p.read_bytes())
            for p in (
                Path(__file__),
                Path(__file__).with_name("price_decisions.py"),
                Path(__file__).with_name("stop_replay.py"),
            )
        },
        "inputs": prior["inputs"],
        "engine": prior["engine"],
        "ticks": TICKS,
        "runs": RUNS,
        "price_policy": "half-up nearest tick, raw and rounded risk gates on both decision and fill; fixed TP1, no recentering",
        "arms": [
            "frozen reference with execution checks",
            "EWMA stop diagnostic",
            "guarded abstention",
        ],
        "warmup": 1000,
        "step": 49,
        "horizon": 48,
        "seed": 104729,
        "fee_bps": 10,
        "slip_bps": 2,
        "risk": 0.005,
        "registration_budget": 223,
        "prior": 199,
        "holm_slots": 6020 + 2 * len(RUNS),
    }
    fid = fingerprint(family)
    specs = {}
    for symbol, start, tf in RUNS:
        end = epoch_ms(END if start == str(DENY[1]) else DENY[0])
        spec = {
            "family": fid,
            "symbol": symbol,
            "timeframe": tf,
            "start": start,
            "model": "tick-corrected stop",
            "stream": "replay",
            "boundaries": [end - i * 120 * MS for i in (3, 2, 1, 0)],
        }
        specs[fingerprint(spec)] = spec
    if len(specs) != 24 or len(specs) + family["prior"] > family["registration_budget"]:
        raise ValueError("registration count")
    return family, specs


def register(store, family, specs):
    if any(t["id"] not in specs for t in store.learning_trials(224)["trials"]):
        raise ValueError("correction budget already committed")
    (CACHE / "manifest.json").write_text(json.dumps(family, sort_keys=True))
    for k, s in specs.items():
        store.register_learning_trial(k, s)
        if store.learning_trial(k)[0] != s:
            raise ValueError("registration mismatch")


def replay(spec, original):
    symbol, tf = spec["symbol"], Timeframe(spec["timeframe"])
    tick = TICKS[symbol]
    step = tf.ms
    rows = []
    longest = 0
    for fine, a in segments(symbol + "-" + spec["start"]):
        bars = np.array(list(aggregate(fine, STEP, step)))
        longest = max(longest, len(bars))
        if len(bars) < 1049:
            continue
        atr = talib.ATR(bars[:, 2], bars[:, 3], bars[:, 4], timeperiod=14)
        for t, raw in decisions(symbol, tf.value, fine):
            i = int((t - bars[0, 0]) // step) - 1
            start = t + step
            end = start + 48 * step
            fold = (t - spec["boundaries"][0]) // (120 * MS)
            if (
                i < 999
                or not 0 <= fold < 3
                or end > spec["boundaries"][fold + 1]
                or i + 50 > len(bars)
            ):
                continue
            if bars[i, 0] + step != t or (rows and t < rows[-1]["label_available_at"]):
                raise ValueError("timing")
            v = sigma(fine, t)
            vol = math.sqrt(v * 48 * step / MS) if v else None
            ref = dict(raw, kind="market") if raw else None
            variant = volatility_plan(ref, float(atr[i]), vol, float(tick))
            w = bars[i + 2 : i + 50]
            window = Bars(w[:, 0].astype(np.int64), *w[:, 1:7].T)
            fill = float(window.o[0])
            events = funding(a, start, end)

            def resolve(p, window=window, start=start, events=events):
                result = settle(p, window, start, tf, events)
                if result is None:
                    raise ValueError("incomplete path")
                return result

            previous = None
            if original is not None:
                legacy = original[t]
                arms = record_json.loads(
                    record_json.dumps(
                        [resolve(ref), resolve(variant), resolve(None)],
                        numpy=True,
                    )
                )
                if arms != legacy["arms"] or bool(variant) != legacy["stop_valid"]:
                    raise ValueError("legacy replay changed")
                if variant:
                    errors = old_reasons(variant, fill)
                    if bool(errors) == arms[1]["acted"]:
                        raise ValueError("unexplained legacy fill")
                    previous = {
                        "open": fill,
                        "entry": variant["entry"],
                        "stop": variant["stop"],
                        "target": variant["target1"],
                        "floor": fill * vol,
                        "reasons": errors,
                        "acted": arms[1]["acted"],
                    }
            cp, cr = priced(ref, fill, float(atr[i]), None, tick)
            vp, vr = priced(variant, fill, float(atr[i]), vol, tick)
            rows.append(
                {
                    "first_input_at": int(fine[0, 0]),
                    "available_at": t,
                    "decision_at": t,
                    "label_available_at": end,
                    "fold": fold,
                    "open": fill,
                    "reference_stop": ref and ref["stop"],
                    "reference_checks": cr,
                    "variant_checks": vr,
                    "previous": previous,
                    "arms": [resolve(cp), resolve(vp), resolve(None)],
                }
            )
    if original is not None and len(rows) != len(original):
        raise ValueError("legacy count changed")
    return longest, record_json.loads(record_json.dumps(rows, numpy=True))


def results(s, rows, longest):
    first = s["boundaries"][0]
    blockers = ["No eligible calibrated classifier", "Incomplete historical blocks"]
    if longest < 1049:
        blockers.insert(0, "Insufficient continuous history")
    diagnostic = summarize(rows, 1, first)
    if min(diagnostic["acted"]) < 30:
        blockers.append("Fewer than 30 acted pairs per arm")
    if diagnostic["active"] and diagnostic["covered"] < 0.8 * diagnostic["active"]:
        blockers.append("Insufficient funding support")
    return {
        "status": "disabled",
        "reasons": blockers,
        "longest": longest,
        "n": len(rows),
        "diagnostic": diagnostic,
        "gated": summarize(rows, 2, first),
        "rows": fingerprint(rows),
        "reference_skips": dict(
            Counter(x["reference_checks"][0] for x in rows if x["reference_checks"])
        ),
        "variant_skips": dict(
            Counter(x["variant_checks"][0] for x in rows if x["variant_checks"])
        ),
        "reference_failures": dict(
            Counter(reason for x in rows for reason in x["reference_checks"])
        ),
        "variant_failures": dict(
            Counter(reason for x in rows for reason in x["variant_checks"])
        ),
        "max_cost_r": max(
            (arm.get("cost_r", 0) for row in rows for arm in row["arms"]), default=None
        ),
        # No available primary comparison. Holm of p=1 is 1 for every ordering.
        "raw_p": [1.0, 1.0],
        "adjusted_p": [1.0, 1.0],
    }


def main():
    CACHE.mkdir(exist_ok=True)
    family, specs = build_specs()
    old = {}
    for s, r in json.loads((OUT / "summary.json").read_bytes()):
        if s["family"] != FAMILY or fingerprint(s) != r["trial"]:
            raise ValueError("trial changed")
        rows = json.loads((OUT / (r["trial"] + ".json")).read_bytes())
        if fingerprint(rows) != r["rows"]:
            raise ValueError("legacy rows changed")
        old[s["symbol"], s["start"], s["timeframe"]] = {
            x["decision_at"]: x for x in rows
        }
    if set(old) != set(SCOPE):
        raise ValueError("prior scope")
    store = LedgerStore(CACHE / "trials.sqlite")
    report = []
    trace = []
    try:
        register(store, family, specs)
        for k, s in specs.items():
            scope = s["symbol"], s["start"], s["timeframe"]
            longest, rows = replay(s, old.get(scope))
            r = results(s, rows, longest)
            store.finish_learning_trial(k, r)
            if store.learning_trial(k)[1] != r:
                raise ValueError("rerun mismatch")
            (CACHE / (k + ".json")).write_bytes(record_json.dumps(rows))
            report.append({"id": k, "spec": s, "result": r})
            trace.extend(
                {"trial": k, "decision": row["decision_at"], **row["previous"]}
                for row in rows
                if row["previous"]
            )
            print(*scope, len(rows), r["diagnostic"]["acted"], flush=True)
    finally:
        store.close()
    if len(trace) != 65 or sum(x["acted"] for x in trace) != 22:
        raise ValueError("unreconciled")
    output = {"manifest": family, "trials": report, "legacy_proposals": trace}
    Path("docs/price-replay-results.json").write_bytes(
        (json.dumps(output, indent=2, sort_keys=True, allow_nan=False) + "\n").encode()
    )


if __name__ == "__main__":
    main()
