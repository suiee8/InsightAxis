"""Phase 25. Run from repo root only. Frozen single-family development replay."""

import json
import math
import sqlite3
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import talib
from insightaxis_api import record_json
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe
from interval_replay import compare, resolve_window
from ma1_barriers import funding
from phase25_data import (
    END,
    EXTRA,
    INTERVALS,
    MS,
    ROOT,
    START,
    SYMBOLS,
    acquire,
    epoch_ms,
    fingerprint,
)
from phase25_runtime import PATCHED_ENGINE, registered_code, registered_family
from price_replay import TICKS, priced
from stop_replay import digest, sigma, volatility_plan

ENGINE = ROOT / "engine.mjs"
D0, D1 = epoch_ms(START), epoch_ms(END)
PAIRS = [
    (s, tf)
    for s in SYMBOLS
    for tf in INTERVALS
    if tf in EXTRA or tf == "1d" or (s in SYMBOLS[2:] and tf in ("1h", "4h"))
]
LEGACY = Path("docs/interval-recovery.json")


def edges(tf, anchor=D0):
    step = INTERVALS[tf]
    width = max(120, math.ceil(36 * 49 * step / MS)) * MS
    # No forward decisions before the embargo and a complete input window.
    first = max(D1 + 8 * MS, math.ceil((anchor + 1000 * step) / MS) * MS)
    return [D1 - i * width for i in (3, 2, 1, 0)], [first + i * width for i in range(4)]


def prior():
    total = 0
    ids = set()
    for folder, file, n in [
        ("phase23", "trials", 627),
        ("safe-volatility", "stop-trials", 8),
        ("safe-volatility/price-audit", "trials", 24),
        ("safe-volatility/interval-recovery", "trials", 6),
    ]:
        path = ROOT.parent / folder / (file + ".sqlite")
        db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            items = db.execute("SELECT id FROM learning_trials_v1").fetchall()
            if len(items) != n:
                raise ValueError("Prior registry drift")
            ids.update(x[0] for x in items)
            total += len(items)
        finally:
            db.close()
    if total - 436 != 229 or len(ids) != total:
        raise ValueError("Registry collision")
    return fingerprint(sorted(ids))


def build():
    ROOT.mkdir(exist_ok=True, parents=True)
    # A local rebuild must never overwrite the recorder with unregistered bytes.
    expected = registered_family()["code"]["engine.mjs"]
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        output = Path(tmp) / "engine.mjs"
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                "import {rolldown} from 'rolldown';const b=await rolldown({input:'scripts/research/phase25_engine.ts',platform:'node'});await b.write({file:process.argv[1],format:'esm'});await b.close()",
                str(output),
            ],
            check=True,
        )
        if digest(output.read_bytes()) != PATCHED_ENGINE:
            raise ValueError("Unregistered Phase 25 bundle")
        if not ENGINE.exists():
            output.replace(ENGINE)
    if digest(ENGINE.read_bytes()) not in (expected, PATCHED_ENGINE):
        raise ValueError("Engine drift")
    parent = json.loads(LEGACY.read_bytes())["family"]
    if (
        subprocess.check_output(["node", str(ENGINE)], text=True).strip()
        != parent["engine"]
    ):
        raise ValueError("Engine identity")
    return parent


def family_for(parent, inputs):
    code = {
        p.name: digest(p.read_bytes())
        for p in [
            Path(__file__),
            Path(__file__).with_name("phase25_engine.ts"),
            Path(__file__).with_name("interval_replay.py"),
            Path(__file__).with_name("phase25_data.py"),
            Path(__file__).with_name("phase25_forward.py"),
            ENGINE,
        ]
    }
    registration = registered_code(parent, code)
    return {
        "parent": fingerprint(parent),
        "prior": 229,
        "prior_ids": prior(),
        "cap": 261,
        "holm_slots": parent["holm_slots"] + 64,
        "code": registration,
        "inputs": inputs,
        "window": [D0, D1],
        "warmup": 1000,
        "spacing": 49,
        "horizon": 48,
        "arms": parent["arms"],
        "ticks": TICKS,
        "policy": parent["policy"],
        "seed": 104729,
        "risk": 0.005,
        "cost_bps": [10, 2],
        "eligible": False,
        "confirmation": "First full UTC day after seven days of embargo and warmup, one fixed three-block review. Missed capture remains missing.",
    }


def specs_for(family):
    specs = {}
    for symbol, tf in PAIRS:
        days = (END - START).days
        anchor = next(
            (
                D0 + lo * MS
                for lo, hi in spans(tf, family["inputs"][symbol], days)
                if hi == days
            ),
            D1,
        )
        historical, forward = edges(tf, anchor)
        spec = {
            "family": fingerprint(family),
            "symbol": symbol,
            "timeframe": tf,
            "stream": "replay",
            "model": "Phase 25 EWMA-stop",
            "boundaries": historical,
            "forward": forward,
            "anchor": anchor,
        }
        specs[fingerprint(spec)] = spec
    return specs


def register(store, family, specs):
    if (
        len(specs) != 32
        or specs != specs_for(family)
        or family["prior"] + len(specs) != family["cap"]
        or family["cap"] != 261
    ):
        raise ValueError("Budget or scope")
    if any(t["id"] not in specs for t in store.learning_trials(262)["trials"]):
        raise ValueError("Unknown trial")
    path = ROOT / "family.json"
    if path.exists() and fingerprint(json.loads(path.read_bytes())) != fingerprint(
        family
    ):
        raise ValueError("Study identity changed")
    if not path.exists():
        path.write_bytes(record_json.dumps(family))
    for key, spec in specs.items():
        store.register_learning_trial(key, spec)
        if store.learning_trial(key)[0] != spec:
            raise ValueError("Identity mismatch")
    print("Registered", fingerprint(family), len(specs), flush=True)


def decision(s, tf, t, raw, atr, fine):
    step = INTERVALS[tf]
    var = sigma(fine, t)
    vol = math.sqrt(var * 48 * step / MS) if var else None
    original = dict(raw, kind="market") if raw else None
    alt = volatility_plan(original, atr, vol, float(TICKS[s]))
    return {
        "decision_at": t,
        "label_available_at": t + 49 * step,
        "original": original,
        "alt": alt,
        "atr": atr,
        "sigma": vol,
    }


def resolve(s, tf, d, w, events):
    start = d["decision_at"] + INTERVALS[tf]
    window = Bars(w[:, 0].astype(np.int64), *w[:, 1:7].T)
    entry = float(window.o[0])
    ref, _ = priced(d["original"], entry, d["atr"], None, TICKS[s])
    alt, _ = priced(d["alt"], entry, d["atr"], d["sigma"], TICKS[s])
    return [
        resolve_window(p, window, start, Timeframe(tf), events)
        for p in (ref, alt, None)
    ]


def engine(s, tf, bars, skip, higher=None):
    if s not in SYMBOLS or tf not in INTERVALS or bars[0, 0] < D0:
        raise ValueError("Scope")
    args = ["node", "--max-old-space-size=128", str(ENGINE), s, tf, str(skip)]
    if higher is not None:
        path = ROOT / "current-higher.json"
        path.write_bytes(record_json.dumps(higher))
        args.append(str(path))
    return json.loads(
        subprocess.check_output(
            args, input=bars.astype("<f8", copy=False).tobytes(), timeout=240
        )
    )


def spans(tf, meta, days):
    bad = set()
    for ref in {"5m", tf, "1d", "4h", "1h", "15m"}:
        if ref in ("5m", tf) or (
            INTERVALS[ref] > INTERVALS[tf] and INTERVALS[ref] % INTERVALS[tf] == 0
        ):
            bad.update(meta["gaps"][ref])
    start = 0
    for i in sorted(bad | {days}):
        if start < i:
            yield start, i
        start = i + 1


def score(spec, series, ctx, meta):
    s, tf = spec["symbol"], spec["timeframe"]
    step = INTERVALS[tf]
    n = MS // step
    edges0 = spec["boundaries"]
    longest = 0
    rows = []
    for lo, hi in spans(tf, meta, (END - START).days):
        bars = np.asarray(series[tf][lo * n : hi * n], dtype="<f8")
        fine = np.asarray(series["5m"][lo * 288 : hi * 288])
        longest = max(longest, len(bars))
        atr = talib.ATR(bars[:, 2], bars[:, 3], bars[:, 4], timeperiod=14)
        # Decision index 18 is the first one with >= 1,000 inputs.
        for skip in range(18, (len(bars) - 120) // 49, 128):
            stop = min(120 + (skip + 127) * 49, len(bars) - 49)
            decisions = engine(s, tf, bars[:stop], skip)
            expected = [
                int(bars[0, 0]) + i * step for i in range(120 + 49 * skip, stop + 1, 49)
            ]
            if [t for t, _ in decisions] != expected:
                raise ValueError("Cadence drift")
            for t, raw in decisions:
                i = (t - int(bars[0, 0])) // step - 1
                end = t + 49 * step
                fold = (t - edges0[0]) // (edges0[1] - edges0[0])
                if not 0 <= fold < 3 or end > edges0[fold + 1]:
                    continue
                d = decision(s, tf, t, raw, float(atr[i]), fine)
                if d["sigma"] is None:
                    continue
                events = funding(ctx, t + step, end)
                arms = resolve(s, tf, d, bars[i + 2 : i + 50], events)
                rows.append(
                    dict(
                        **d,
                        first_input_at=int(bars[0, 0]),
                        available_at=t,
                        arms=arms,
                        fold=fold,
                    )
                )
    rows = record_json.loads(record_json.dumps(rows, numpy=True))
    return rows, {
        "longest": longest,
        "n": len(rows),
        "rows": fingerprint(rows),
        "diagnostic": compare(rows, edges0, 1),
        "gated": compare(rows, edges0, 2),
        "status": "disabled",
        "raw_p": [1.0, 1.0],
        "adjusted_p": [1.0, 1.0],
        "reason": "Incomplete blocks and no qualified calibrated classifier"
        if rows
        else "Insufficient contiguous history",
    }


def main():
    from ma1_data import BUDGET, used_bytes

    if used_bytes() + 512 * 1024**2 > BUDGET:
        raise ValueError("Archive budget")
    parent = build()
    inputs = {}
    for s in SYMBOLS:
        inputs[s] = acquire(s)[2]
    family = family_for(parent, inputs)
    specs = specs_for(family)
    store = LedgerStore(ROOT / "trials.sqlite")
    trials = []
    try:
        register(store, family, specs)
        for s in SYMBOLS:
            series, ctx, meta = acquire(s)
            if meta != inputs[s]:
                raise ValueError("Input drift")
            for key, spec in specs.items():
                if spec["symbol"] != s:
                    continue
                rows, result = score(spec, series, ctx, meta)
                store.finish_learning_trial(key, result)
                if store.learning_trial(key)[1] != result:
                    raise ValueError("Outcome drift")
                (ROOT / (key + ".json")).write_bytes(record_json.dumps(rows))
                trials.append({"id": key, "spec": spec, "result": result})
                print(s, spec["timeframe"], result["diagnostic"], flush=True)
            del series
    finally:
        store.close()
    report = {"family": family, "trials": trials}
    Path("docs/phase25.json").write_bytes(
        (json.dumps(report, indent=2, sort_keys=True, allow_nan=False) + "\n").encode()
    )
    from phase25_forward import publish

    publish(report, {})


if __name__ == "__main__":
    main()
