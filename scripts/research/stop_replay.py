"""Registered, non-promotable stop ablation and guarded paper replay."""

import hashlib
import json
import math
import subprocess
from datetime import date
from pathlib import Path

import numpy as np
from insightaxis_api import record_json
import talib
from insightaxis_api.ledger.perp_models import settle
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.ledger.temporal_risk import return_drawdown
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe
from ma1_barriers import bootstrap, funding
from model_metrics import paired
from quant_archive import aggregate
from safe_context import (
    DENY,
    EARLY,
    END,
    MS,
    OUT,
    STEP,
    SYMBOLS,
    epoch_ms,
    fingerprint,
    guard,
)

ENGINE = OUT / "engine.mjs"
PARENT = "8552e1dab68b6d0cdd4cbf3b4f202d3c4a2b91186b01afea30d1471a321b6bff"
SCOPE = [(s, str(DENY[1]), "5m") for s in SYMBOLS] + [
    (s, str(EARLY), tf) for s in SYMBOLS[:2] for tf in ("5m", "15m")
]


def digest(b):
    return hashlib.sha256(b).hexdigest()


def load(name):
    doc = json.loads((OUT / (name + ".json")).read_bytes())
    m = doc["meta"]
    if (
        fingerprint(doc["log"]) != m["receipts"]
        or name != m["symbol"] + "-" + m["start"]
    ):
        raise ValueError("receipt mismatch")
    guard(date.fromisoformat(m["start"]), date.fromisoformat(m["end"]))
    with np.load(OUT / (name + ".npz")) as f:
        arrays = dict(f)
    for k, v in arrays.items():
        if digest(v.tobytes()) != m["hashes"][k]:
            raise ValueError("input changed")
        if len(v) and (
            np.any(np.diff(v[:, 0]) <= 0)
            or v[0, 0] < epoch_ms(date.fromisoformat(m["start"]))
            or v[-1, 0] >= epoch_ms(date.fromisoformat(m["end"]))
        ):
            raise ValueError("timeline")
    return m, arrays


def register(store):
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            "import {rolldown} from 'rolldown';const b=await rolldown({input:'scripts/research/stop_engine.ts',platform:'node'});await b.write({file:'data/quant-research/safe-volatility/engine.mjs',format:'esm'});await b.close()",
        ],
        check=True,
    )
    files = [
        "docs/MODEL-DESIGN.md",
        "apps/api/uv.lock",
        "package-lock.json",
        str(ENGINE),
        *[
            "scripts/research/" + n
            for n in (
                "safe_context.py",
                "stop_replay.py",
                "stop_engine.ts",
                "ma1_barriers.py",
                "model_metrics.py",
                "perp_archive.py",
                "ma1_rest.py",
                "perp_coverage.py",
                "quant_archive.py",
            )
        ],
        *[
            "apps/api/src/insightaxis_api/ledger/" + n + ".py"
            for n in ("perp_models", "resolve", "replay", "temporal_risk")
        ],
    ]
    inputs = {s + "-" + d: load(s + "-" + d)[0] for s, d, _ in SCOPE}
    family = {
        "parent": PARENT,
        "protocol": "2026-12-13 stop-only diagnostic",
        "scope": SCOPE,
        "engine": subprocess.check_output(["node", str(ENGINE)], text=True).strip(),
        "inputs": inputs,
        "code": {f: digest(Path(f).read_bytes()) for f in files},
        "seed": 104729,
        "stop": "3 complete UTC days EWMA .94 scaled 48 bars; round outward; same TP1, side, invalidation",
        "reference": "resampled frozen engine, 1000 bars, skip retained",
        "cost": [10, 2],
        "risk": 0.005,
        "methods": "paired daily blocks, nominal and stress; no calibration so guarded policy abstains",
        "prior_registrations": 627,
        "revision": subprocess.check_output(
            ["git", "rev-parse", "ee2a58f"], text=True
        ).strip(),
        "holm_slots": 6004 + 2 * len(SCOPE),
        "eligible": False,
    }
    key = fingerprint(family)
    specs = {}
    for s, d, tf in SCOPE:
        cutoff = epoch_ms(DENY[0] if d == str(EARLY) else END)
        spec = {
            "family": key,
            "symbol": s,
            "timeframe": tf,
            "start": d,
            "horizon": 48,
            "spacing": 49,
            "boundaries": [cutoff - i * 120 * MS for i in (3, 2, 1, 0)],
            "stream": "replay",
            "model": "EWMA-stop",
        }
        specs[fingerprint(spec)] = spec
    if len(specs) + 191 > 200 or any(
        t["id"] not in specs for t in store.learning_trials(200)["trials"]
    ):
        raise ValueError("registration changed or capacity exceeded")
    (OUT / ("family-" + key + ".json")).write_text(json.dumps(family, sort_keys=True))
    for k, spec in specs.items():
        store.register_learning_trial(k, spec)
        if store.learning_trial(k)[0] != spec:
            raise ValueError("registration")
    print("registered", key, len(specs), flush=True)
    return specs, inputs


def sigma(fine, close):
    midnight = close // MS * MS
    start = midnight - 3 * MS - STEP
    i = int((start - fine[0, 0]) // STEP)
    if i < 0:
        return None
    window = fine[i : i + 865]
    if len(window) != 865 or not np.array_equal(
        window[:, 0], start + np.arange(865) * STEP
    ):
        return None
    rv = (np.diff(np.log(window[:, 4])) ** 2).reshape(3, 288).sum(axis=1)
    v = rv[0]
    for x in rv[1:]:
        v = 0.94 * v + 0.06 * x
    return float(v) if v > 0 else None


def volatility_plan(plan, atr, vol, tick):
    if not plan or not vol or not atr > 0:
        return None
    entry = plan["entry"]
    side = 1 if plan["side"] == "long" else -1
    price = entry - side * max(atr * 0.5, entry * vol)
    stop = (math.floor(price / tick) if side == 1 else math.ceil(price / tick)) * tick
    risk = side * (entry - stop)
    room = side * (plan["target1"] - entry)
    if (
        stop <= 0
        or not max(atr * 0.5, entry * vol) <= risk <= 5 * atr
        or room < risk
        or 0.0012 * (entry + plan["target1"]) > 0.25 * room
    ):
        return None
    return dict(plan, stop=stop, atr=atr, sigma=vol, constrained=True, kind="market")


def score_segment(a, fine, spec):
    tf = Timeframe(spec["timeframe"])
    step = tf.ms
    bars = np.array(list(aggregate(fine, STEP, step)))
    if len(bars) < 1049:
        return
    atr = talib.ATR(bars[:, 2], bars[:, 3], bars[:, 4], timeperiod=14)
    market = spec["symbol"]
    decisions = json.loads(
        subprocess.check_output(
            ["node", str(ENGINE), market, tf.value], input=fine.astype("<f8").tobytes()
        )
    )
    for close, original in decisions:
        i = int((close - bars[0, 0]) // step) - 1
        start = close + step
        end = start + 48 * step
        first = spec["boundaries"][0]
        fold = (close - first) // (120 * MS)
        if (
            i < 999
            or not 0 <= fold < 3
            or end > spec["boundaries"][fold + 1]
            or i + 50 > len(bars)
        ):
            continue
        if bars[i, 0] + step != close:
            raise ValueError("misaligned")
        var = sigma(fine, close)
        vol = math.sqrt(var * 48 * step / MS) if var else None
        plan = dict(original, kind="market") if original else None
        variant = volatility_plan(
            plan, float(atr[i]), vol, 0.1 if market == "BTCUSDT" else 0.01
        )
        w = bars[i + 2 : i + 50]
        window = Bars(w[:, 0].astype(np.int64), *w[:, 1:7].T)
        carry = funding(a, start, end)
        arms = [settle(p, window, start, tf, carry) for p in (plan, variant, None)]
        if any(x is None for x in arms):
            raise ValueError("unresolved")
        pos = np.searchsorted(a["oi"][:, 0], close, side="right") - 1
        oi = pos >= 0 and 0 <= close - a["oi"][pos, 0] < STEP
        yield {
            "decision_at": close,
            "available_at": close,
            "label_available_at": end,
            "first_input_at": int(fine[0, 0]),
            "fold": fold,
            "oi": bool(oi),
            "sigma": vol,
            "signal": bool(plan),
            "stop_valid": bool(variant),
            "arms": arms,
        }


def summarize(rows, j, first):
    pairs = []
    active = covered = 0
    for r in rows:
        x, y = r["arms"][0], r["arms"][j]
        acted = x["acted"] or y["acted"]
        active += acted
        if any(z["net_r"] is None for z in (x, y)):
            continue
        covered += acted
        if any(z.get("ambiguous") for z in (x, y)):
            continue
        pairs.append((r["decision_at"], x, y))
    result = {
        "n": len(pairs),
        "active": active,
        "covered": covered,
        "acted": [sum(z[i]["acted"] for z in pairs) for i in (1, 2)],
    }
    if not pairs:
        return result
    days = np.array([(p[0] - first) // MS for p in pairs])
    result.update(
        days=len(set(days)), folds=np.bincount(days // 120, minlength=3).tolist()
    )
    for metric in ("net_r", "stress_r"):
        x, y = np.array([[p[1][metric], p[2][metric]] for p in pairs]).T
        effect = {
            "means": [float(x.mean()), float(y.mean())],
            "delta": float((y - x).mean()),
            "p": 1.0,
        }
        if min(result["folds"]) >= 30 and result["days"] >= 30:
            test = paired(days, -x, -y)
            effect.update(interval=test["interval"], p=test["p"])
        elif result["days"] >= 30:
            effect.update(descriptive_interval=bootstrap(days, y - x))
        result[metric] = effect
    result["drawdown"] = []
    for i in (1, 2):
        daily = np.zeros(361)
        for t, *arms in pairs:
            z = arms[i - 1]
            d = (z.get("exit_at", t) - first) // MS
            daily[d] = (1 + daily[d]) * (1 + 0.005 * z["net_r"]) - 1
        result["drawdown"].append(float(return_drawdown(daily, percentage=True)))
    return result


def run():
    store = LedgerStore(OUT / "stop-trials.sqlite")
    try:
        specs, inputs = register(store)
        for k, spec in specs.items():
            if store.learning_trial(k)[1] is not None:
                continue
            name = spec["symbol"] + "-" + spec["start"]
            m, a = load(name)
            if m != inputs[name]:
                raise ValueError("input changed")
            data = a["bars"]
            rows = []
            for fine in np.split(data, np.flatnonzero(np.diff(data[:, 0]) != STEP) + 1):
                rows.extend(score_segment(a, fine, spec))
            rows = record_json.loads(record_json.dumps(rows, numpy=True))
            first = spec["boundaries"][0]
            result = {
                "n": len(rows),
                "signals": sum(r["signal"] for r in rows),
                "oi": sum(r["oi"] for r in rows),
                "valid": sum(r["stop_valid"] for r in rows),
                "sigma_available": sum(r["sigma"] is not None for r in rows),
                "diagnostic": summarize(rows, 1, first),
                "gated": summarize(rows, 2, first),
                "status": "disabled",
                "reason": "No qualified classifier or paired approval; incomplete blocks",
                # Both confirmatory slots are unavailable under incomplete blocks.
                # A missing test at p=1 stays 1 at any rank of the enlarged Holm family.
                "raw_p": [1.0, 1.0],
                "adjusted_p": [1.0, 1.0],
                "trial": k,
                "rows": fingerprint(rows),
            }
            (OUT / (k + ".json")).write_text(
                json.dumps(rows, sort_keys=True, allow_nan=False)
            )
            store.finish_learning_trial(k, result)
            print(k, name, spec["timeframe"], len(rows), flush=True)
        report = [(s, store.learning_trial(k)[1]) for k, s in specs.items()]
        (OUT / "summary.json").write_text(
            json.dumps(report, sort_keys=True, allow_nan=False)
        )
    finally:
        store.close()


if __name__ == "__main__":
    run()
