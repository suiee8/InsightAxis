"""Six isolated, disabled pre-holdout comparisons. Frozen price replay stays immutable."""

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
from interval_inventory import (
    DENY,
    EARLY,
    HIGH,
    MS,
    ROOT,
    STEP,
    SYMBOLS,
    Partition,
    check,
    epoch_ms,
    fingerprint,
    prices,
    runs,
)
from ma1_barriers import funding
from model_metrics import paired
from price_replay import TICKS, priced
from quant_archive import aggregate
from stop_replay import digest, sigma, volatility_plan

ENGINE = ROOT / "interval-engine.mjs"
CUTOFF = epoch_ms(DENY[0])
PAIRS = [(symbol, tf) for symbol in SYMBOLS[:2] for tf in HIGH]


def boundaries(tf):
    width = max(120, math.ceil(36 * 49 * Timeframe(tf).ms / MS))
    return [CUTOFF - i * width * MS for i in (3, 2, 1, 0)]


def manifest(inventories):
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            "import {rolldown} from 'rolldown';const b=await rolldown({input:'scripts/research/interval_engine.ts',platform:'node'});await b.write({file:'data/quant-research/safe-volatility/interval-recovery/interval-engine.mjs',format:'esm'});await b.close()",
        ],
        check=True,
    )
    parent = json.loads(Path("docs/price-replay-results.json").read_bytes())["manifest"]
    engine = subprocess.check_output(["node", str(ENGINE)], text=True).strip()
    if engine != parent["engine"]:
        raise ValueError("reference changed")
    files = [
        Path(__file__).with_name(name)
        for name in (
            "interval_engine.ts",
            "interval_inventory.py",
            "interval_replay.py",
            "price_replay.py",
            "stop_replay.py",
            "ma1_inventory.py",
            "ma1_barriers.py",
            "model_metrics.py",
            "safe_context.py",
            "quant_archive.py",
            "perp_coverage.py",
            "perp_archive.py",
            "ma1_rest.py",
            "ma1_data.py",
        )
    ]
    files += [
        Path(x)
        for x in (
            "package-lock.json",
            "apps/api/uv.lock",
            "docs/MODEL-DESIGN.md",
            "apps/api/src/insightaxis_api/ledger/perp_models.py",
            "apps/api/src/insightaxis_api/ledger/resolve.py",
            "apps/api/src/insightaxis_api/ledger/replay.py",
            "apps/api/src/insightaxis_api/ledger/temporal_risk.py",
        )
    ]
    family = {
        "parent": fingerprint(parent),
        "revision": "7a513090356722a3d49a4f37389e4813cb664c4c",
        "protocol": "2026-12-13 six early recovery trials only",
        "prior": 223,
        "cap": 229,
        "holm_slots": parent["holm_slots"] + 12,
        "inputs": {s: fingerprint(d) for s, d in inventories.items()},
        "code": {p.name: digest(p.read_bytes()) for p in files},
        "bundle": digest(ENGINE.read_bytes()),
        "engine": engine,
        "pairs": PAIRS,
        "warmup": 1000,
        "horizon": 48,
        "spacing": 49,
        "cost_bps": [10, 2],
        "seed": 104729,
        "policy": parent["price_policy"],
        "arms": parent["arms"],
        "risk": 0.005,
        "ticks": TICKS,
        "window": [str(EARLY), str(DENY[0])],
        "ewma": "three completed UTC days, decay .94, 48 chart bars",
        "eligible": False,
    }
    key = fingerprint(family)
    specs = {}
    for s, tf in PAIRS:
        spec = {
            "family": key,
            "symbol": s,
            "timeframe": tf,
            "stream": "replay",
            "boundaries": boundaries(tf),
            "model": "EWMA-stop recovery",
        }
        specs[fingerprint(spec)] = spec
    return family, specs


def register(store, family, specs):
    if (
        len(specs) != 6
        or len(specs) + family["prior"] > family["cap"]
        or any(row["id"] not in specs for row in store.learning_trials(230)["trials"])
    ):
        raise ValueError("registration budget")
    (ROOT / "family.json").write_text(json.dumps(family, sort_keys=True))
    for k, spec in specs.items():
        store.register_learning_trial(k, spec)
        if store.learning_trial(k)[0] != spec:
            raise ValueError("trial identity")
    print("Registered", fingerprint(family), len(specs), flush=True)


def read_run(symbol, doc, lo, hi):
    if not epoch_ms(EARLY) <= lo < hi <= CUTOFF:
        raise ValueError("outside early window")
    parents = []
    for month in doc["months"]:
        if not month["from"] or not lo <= month["from"] < hi:
            continue
        p = Partition(
            symbol,
            "um",
            "klines",
            "5m",
            date.fromisoformat(month["start"]),
            date.fromisoformat(month["end"]),
        )
        check(p)
        log = []
        block = prices(p, log)
        if not log or any(item not in doc["receipts"] for item in log):
            raise ValueError("parent receipt changed")
        parents.append(np.asarray(block))
    fine = np.concatenate(parents)
    if not np.array_equal(fine[:, 0], np.arange(lo, hi, STEP)):
        raise ValueError("gap")
    return fine


def resolve_window(plan, window, start, tf, events):
    result = settle(plan, window, start, tf, events)
    if result is None:
        raise ValueError("unresolved")
    return result


def score(spec, doc):
    s = spec["symbol"]
    tf = Timeframe(spec["timeframe"])
    step = tf.ms
    edges = spec["boundaries"]
    tick = TICKS[s]
    ctx = {"events": np.asarray(doc["events"]).reshape(-1, 3), "ranges": doc["ranges"]}
    rows = []
    spans = runs(doc, tf.value)
    for lo, hi in spans:
        if hi <= edges[0] or hi - lo < 1049 * step:
            continue
        fine = read_run(s, doc, lo, hi)
        bars = np.asarray(list(aggregate(fine, STEP, step)), dtype="<f8")
        if not np.array_equal(bars[:, 0], np.arange(lo, hi, step)):
            raise ValueError("aggregation")
        atr = talib.ATR(bars[:, 2], bars[:, 3], bars[:, 4], timeperiod=14)
        decisions = json.loads(
            subprocess.check_output(
                ["node", str(ENGINE), s, tf.value], input=bars.tobytes()
            )
        )
        if [t for t, _ in decisions] != list(range(lo + 120 * step, hi + 1, 49 * step)):
            raise ValueError("engine cadence")
        for t, raw in decisions:
            i = (t - lo) // step - 1
            start = t + step
            end = start + 48 * step
            fold = (t - edges[0]) // (edges[1] - edges[0])
            if i < 999 or not 0 <= fold < 3 or end > min(hi, edges[fold + 1]):
                continue
            if rows and t < rows[-1]["label_available_at"]:
                raise ValueError("overlap")
            var = sigma(fine, t)
            vol = math.sqrt(var * 48 * step / MS) if var else None
            original = dict(raw, kind="market") if raw else None
            alt = volatility_plan(original, float(atr[i]), vol, float(tick))
            w = bars[i + 2 : i + 50]
            window = Bars(w[:, 0].astype(np.int64), *w[:, 1:7].T)
            entry = float(window.o[0])
            ref, ref_check = priced(original, entry, float(atr[i]), None, tick)
            candidate, candidate_check = priced(alt, entry, float(atr[i]), vol, tick)
            events = funding(ctx, start, end)
            arms = [
                resolve_window(p, window, start, tf, events)
                for p in (ref, candidate, None)
            ]
            rows.append(
                {
                    "decision_at": t,
                    "available_at": t,
                    "first_input_at": lo,
                    "label_available_at": end,
                    "fold": fold,
                    "arms": arms,
                    "reference_checks": ref_check,
                    "variant_checks": candidate_check,
                    "proposed": alt is not None,
                    "sigma": vol,
                }
            )
    return spans, record_json.loads(record_json.dumps(rows, numpy=True))


def compare(rows, edges, arm):
    valid = []
    active = covered = 0
    for row in rows:
        a, b = row["arms"][0], row["arms"][arm]
        acted = a["acted"] or b["acted"]
        active += acted
        if a["net_r"] is None or b["net_r"] is None:
            continue
        covered += acted
        if a.get("ambiguous") or b.get("ambiguous"):
            continue
        valid.append((row["decision_at"], a, b))
    days = np.array([(t - edges[0]) // MS for t, _, _ in valid], dtype=int)
    width = (edges[1] - edges[0]) // MS
    folds = np.bincount(days // width, minlength=3).tolist()
    acted = [sum(x[i]["acted"] for x in valid) for i in (1, 2)]
    result = {
        "n": len(valid),
        "active": active,
        "covered": covered,
        "acted": acted,
        "days": len(set(days)),
        "folds": folds,
        "unpriced": active - covered,
        "ambiguous_after_funding": len(rows) - len(valid) - (active - covered),
    }
    if (
        min(acted) < 30
        or min(folds) < 30
        or result["days"] < 30
        or covered < 0.8 * active
    ):
        return result
    for metric in ("net_r", "stress_r"):
        x, y = np.array([[a[metric], b[metric]] for _, a, b in valid]).T
        result[metric] = paired(days, -x, -y, horizon=max(1, width // 36), width=width)
    dd = []
    for i in (1, 2):
        daily = np.zeros(3 * width + 1)
        for pair in valid:
            z = pair[i]
            d = (z.get("exit_at", pair[0]) - edges[0]) // MS
            daily[d] = (1 + daily[d]) * (1 + 0.005 * z["net_r"]) - 1
        dd.append(float(return_drawdown(daily, percentage=True)))
    result["drawdown"] = dd
    return result


def main():
    inventories = {
        s: json.loads((ROOT / (s + "-early.json")).read_bytes()) for s in SYMBOLS[:2]
    }
    family, specs = manifest(inventories)
    store = LedgerStore(ROOT / "trials.sqlite")
    trials = []
    try:
        register(store, family, specs)
        for k, spec in specs.items():
            spans, rows = score(spec, inventories[spec["symbol"]])
            longest = max(
                ((hi - lo) // Timeframe(spec["timeframe"]).ms for lo, hi in spans),
                default=0,
            )
            result = {
                "status": "disabled",
                "n": len(rows),
                "rows": fingerprint(rows),
                "longest": longest,
                "spans": spans,
                "proposals": sum(r["proposed"] for r in rows),
                "diagnostic": compare(rows, spec["boundaries"], 1),
                "gated": compare(rows, spec["boundaries"], 2),
                "reason": "Insufficient contiguous history"
                if not rows
                else "Incomplete blocks and no qualified calibrated classifier",
                "raw_p": [1.0, 1.0],
                "adjusted_p": [1.0, 1.0],
            }
            store.finish_learning_trial(k, result)
            if store.learning_trial(k)[1] != result:
                raise ValueError("changed outcome")
            (ROOT / (k + ".json")).write_bytes(record_json.dumps(rows))
            trials.append({"id": k, "spec": spec, "result": result})
            print(
                spec["symbol"],
                spec["timeframe"],
                longest,
                len(rows),
                result["diagnostic"],
                flush=True,
            )
    finally:
        store.close()
    report = {
        "family": family,
        "trials": trials,
        "recent_staging": {
            s: json.loads((ROOT / (s + "-recent.json")).read_bytes()) for s in SYMBOLS
        },
    }
    Path("docs/interval-recovery.json").write_bytes(
        (json.dumps(report, indent=2, sort_keys=True, allow_nan=False) + "\n").encode()
    )


if __name__ == "__main__":
    main()
