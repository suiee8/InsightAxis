"""Register the full family, run offline, then publish immutable disabled/pass reasons."""

import argparse
import hashlib
import json
import math
import os
import subprocess
import sys
from datetime import date
from pathlib import Path

for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "POLARS_MAX_THREADS"):
    os.environ[k] = "1"

import numpy as np

from model_metrics import DAY, decision, holm
from quant_archive import INTERVALS, aggregate

ROOT = Path("data/quant-research/phase23")
INPUT = "f6876aa12f636f47df41d3ff668ddcc7726d17b33fbf2ad0783699412cac07c9"
GRID = ROOT / "entries.mjs"
GRID_RULES = {
    "entries": ["market", 0.382, 0.5, 0.618],
    "stop": ["structure", "volatility", "mae75"],
    "tp": ["structure", "mfe50"],
    "sides": ["long", "short"],
    "maximum_cost_share": 0.25,
    "min_probability": 0.55,
    "atr": [0.5, 5],
    "limit_bars": 3,
    "quantiles": [0.1, 0.25, 0.5, 0.75, 0.9],
}
CUTOFF = {"early": date(2025, 3, 1), "recent": date(2026, 12, 12)}
TF = ("5m", "15m", "1h", "4h", "1d")
SYMBOLS = ("BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT")
PEER = dict(zip(SYMBOLS, ("ETHUSDT", "BTCUSDT", "XAGUSDT", "XAUUSDT"), strict=True))
PLAN = ("MFE", "MAE", "logistic", "boost")
DAILY = ("GARCH", "GJR", "HAR", "HMM2", "HMM3")


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, allow_nan=False).encode()).hexdigest()


def file_digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def trials():
    for era in CUTOFF:
        for symbol in SYMBOLS:
            for tf in TF:
                for name in ("OLS", "ridge", "ARIMA", "VAR", "Kalman", *PLAN):
                    yield era, symbol, tf, name, 48 if name in PLAN else 1
            for name in DAILY:
                for h in (1, 7) if name in DAILY[:3] else (1,):
                    yield era, symbol, "1d", name, h
            if symbol in SYMBOLS[::2]:
                yield era, symbol, "4h", "OU", 6
        yield era, "BTCUSDT", "4h", "PCA", 1


def register(store):
    subprocess.run(["node", "scripts/research/bundle_grid.mjs", str(GRID)], check=True)
    engine = subprocess.check_output(["node", str(GRID)], input=b"").decode().strip()
    code = {
        str(f): file_digest(f)
        for f in [
            *Path("scripts/research").glob("model_*.py"),
            *Path("scripts/research").glob("perp_*.py"),
            Path("scripts/research/entry_grid.ts"),
            Path("packages/agent/src/planEntries.ts"),
            Path("apps/api/uv.lock"),
            Path("package-lock.json"),
        ]
    }
    family = dict(
        protocol=file_digest("docs/MODEL-DESIGN.md"),
        input=INPUT,
        source=code,
        revision="74f41aa",
        engine=engine,
        seed=104729,
        fee=10,
        slippage=2,
        grid=GRID_RULES,
        universe=SYMBOLS,
        scope=list(trials()),
        embargo_days=7,
        folds=3,
        filter="closed_only",
        reference={
            "variance": ["EWMA", "naive"],
            "returns": ["zero", "mean"],
            "classifier": ["rate", "simple", "logistic"],
            "regime": ["terciles"],
            "trend": ["EMA", "HMA"],
            "ratio": ["walk"],
            "excursion": ["unconditional"],
            "PCA": ["diagonal", "equal"],
        },
    )
    family_id = digest(family)
    (ROOT / f"family-{family_id}.json").write_text(json.dumps(family, sort_keys=True))
    specs = {}
    for era, symbol, tf, name, h in trials():
        end = (CUTOFF[era] - date(1970, 1, 1)).days * DAY
        width = max(120, math.ceil(36 * 49 * INTERVALS[tf] / DAY)) if name in PLAN else 120
        spec = dict(
            family=family_id,
            model=name,
            venue="binance",
            symbol=symbol[:-4] + "/USDT:USDT",
            timeframe=tf,
            horizon=h,
            era=era,
            stream="replay",
            engine_fingerprint=engine,
            validation_end=end,
            width=width,
            boundaries=[end - j * width * DAY for j in (3, 2, 1, 0)],
        )
        key = digest(spec)
        store.register_learning_trial(key, spec)
        specs[key] = spec
    return family_id, specs


def prepare():
    from perp_archive import validated, plan, identity
    from perp_coverage import read

    manifest = json.loads((ROOT / f"inputs-{INPUT}.json").read_text())
    if digest(manifest) != INPUT:
        raise ValueError("changed input inventory")
    allowed = {(x["symbol"], x["start"]): x for x in manifest if "accepted" in x}
    index = {}
    for symbol in SYMBOLS[:2]:
        # Only early crypto has the minimum 360 admissible days for this registered cutoff.
        parts = sorted((p for p in plan(symbol, CUTOFF["early"], "5m")), key=lambda p: p.start)
        for tf in TF:
            files, count = [], 0
            for p in reversed(parts):
                meta = allowed[symbol, str(p.start)]
                if tf not in meta["accepted"]:
                    break
                files.append((p, meta))
                count += (p.end - p.start).days
                if count >= (1300 if tf in ("5m", "1d") else 600):
                    break
            if count < 360:
                continue
            dest = ROOT / f"{symbol}-{tf}-{INPUT}.bin"
            with dest.open("wb") as out:
                for p, meta in reversed(files):
                    receipt = validated(p)
                    if digest(receipt) != meta["parents"]["5m"] or receipt["instrument"] != identity(symbol):
                        raise ValueError("changed parent")
                    values = read(p, receipt)
                    np.asarray(list(aggregate(values, 300000, INTERVALS[tf])), dtype="<f8").tofile(out)
            index[symbol + tf] = [dest.name, file_digest(dest)]
    return index


def evaluate(spec, index):
    from model_walk import diagnostics, hmm_trial, ratio_trial, volatility
    from model_plans import excursion_trial, entry_rows

    name, tf = spec["model"], spec["timeframe"]
    symbol = spec["symbol"].split("/")[0] + "USDT"
    cutoff = spec["validation_end"]
    if spec["era"] == "recent":
        raise ValueError("41 days available, 360 minimum")
    if symbol in SYMBOLS[2:] or name == "PCA":
        raise ValueError(
            "no eligible synchronized four-perpetual era" if name == "PCA" else "no eligible history"
        )
    if name in ("boost", "logistic"):
        raise ValueError("no receipt for decision-time funding publication")

    def bars(asset, interval):
        if asset + interval not in index:
            raise ValueError("discontinuous OOS calendar")
        filename, sha = index[asset + interval]
        if filename != f"{asset}-{interval}-{INPUT}.bin" or file_digest(ROOT / filename) != sha:
            raise ValueError("changed feature file")
        data = np.memmap(ROOT / filename, dtype="<f8", mode="r").reshape(-1, 7)
        if data[-1, 0] + INTERVALS[interval] != cutoff or not np.all(
            np.diff(data[:, 0]) == INTERVALS[interval]
        ):
            raise ValueError("feature timeline")
        return data

    if name in DAILY:
        fine = bars(symbol, "5m")
        close = fine[:, 4].reshape(-1, 288)
        ts = fine[::288, 0].astype(np.int64)[1:]
        r = np.diff(np.log(close[:, -1]))
        rv = (np.diff(np.log(fine[287:, 4])) ** 2).reshape(-1, 288).sum(1)
        if name != "HAR":
            daily = bars(symbol, "1d")
            if not np.array_equal(daily[-len(ts) :, 0], ts):
                raise ValueError("daily parent gap")
        if name.startswith("HMM"):
            return hmm_trial(ts, r, rv, cutoff, int(name[-1]))
        return volatility(name, ts, r, rv, cutoff, spec["horizon"])
    data = bars(symbol, tf)
    if tf == "5m":
        data = data[-600 * 288 :]
    if name in ("MFE", "MAE"):
        return excursion_trial(entry_rows(data, GRID), int(name == "MAE"), cutoff, spec["width"])
    log = np.log(data[:, 4])
    ts = data[:, 0].astype(np.int64)
    peer = None
    if name in ("OU", "VAR"):
        other = bars(PEER[symbol], tf)
        if not np.array_equal(other[:, 0], ts):
            raise ValueError("peer gap")
        peer = np.log(other[:, 4])
    if name == "OU":
        return ratio_trial(ts, log - peer, cutoff)
    return diagnostics(name, ts, log, peer, cutoff)


def peak_mib():
    if sys.platform == "win32":
        import ctypes
        counters = (ctypes.c_size_t * 9)()
        counters[0] = ctypes.sizeof(counters)
        if not ctypes.windll.psapi.GetProcessMemoryInfo(
            ctypes.c_void_p(-1), ctypes.byref(counters), ctypes.sizeof(counters)
        ):
            raise RuntimeError("memory measurement unavailable")
        return round(counters[1] / 2**20, 2)
    import resource
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (2**20 if sys.platform=="darwin" else 1024), 2)


def worker(batch):
    import sqlite3
    import time

    db = sqlite3.connect((ROOT / "trials.sqlite").resolve().as_uri() + "?mode=ro", uri=True)
    for key, spec in batch["specs"].items():
        checkpoint = ROOT / f"score-{key}.json"
        registered = db.execute("SELECT request FROM learning_trials_v1 WHERE id=?", (key,)).fetchone()
        if not registered or json.loads(registered[0]) != spec or digest(spec) != key:
            raise ValueError("trial mismatch")
        if checkpoint.exists():
            continue
        start = time.monotonic()
        try:
            if peak_mib() > 256:
                raise ValueError("worker memory limit")
            result = evaluate(spec, batch["index"])
            json.dumps(result, allow_nan=False)
        except (ValueError, RuntimeError, FloatingPointError, np.linalg.LinAlgError, IndexError) as exc:
            result = {"reason": str(exc)[:110] if type(exc) is ValueError else type(exc).__name__}
        result["worker_peak_mib"] = peak_mib()
        if result["worker_peak_mib"] > 256:
            result["guard"] = False
            result["reason"] = "worker memory limit"
        result["seconds"] = round(time.monotonic() - start, 3)
        tmp = checkpoint.with_suffix(".tmp")
        tmp.write_text(json.dumps(result, allow_nan=False))
        tmp.replace(checkpoint)


def finalize(store, family, specs):
    results, raw = {}, {}
    for key, spec in specs.items():
        r = json.loads((ROOT / f"score-{key}.json").read_text())
        results[key] = r
        # An unavailable comparator remains in the correction family at p=1.
        n = {"HMM2": 1, "HMM3": 1, "MFE": 1, "MAE": 1, "OU": 1, "boost": 3}.get(spec["model"], 2)
        for j in range(n):
            raw[key, j] = list(r.get("tests", {}).values())[j]["p"] if r.get("tests") else 1.0
        if spec["model"] in ("OLS", "ridge", "VAR", "ARIMA", "GARCH", "GJR", "HAR"):
            for j in range(2):
                raw[key, "MSE", j] = list(r["MSE"].values())[j]["p"] if r.get("MSE") else 1.0
        for j, pair in enumerate(r.get("granger", [])):
            for k, p in enumerate(pair):
                raw[key, "lag", j, k] = p
    adjusted = holm(raw)
    for key, r in results.items():
        for j, test in enumerate(r.get("tests", {}).values()):
            test["adjusted"] = adjusted[key, j]
        for j, test in enumerate(r.get("MSE", {}).values()):
            test["adjusted"] = adjusted[key, "MSE", j]
        if r.get("granger"):
            r["granger_adjusted"] = [
                [adjusted[key, "lag", j, k] for k in range(2)] for j in range(len(r["granger"]))
            ]
        if "reason" not in r:
            r["reason"] = decision(r["tests"], r["threshold"]) if r["guard"] else "secondary gate failed"
        r.update(status="disabled", valid=False, value=None, uncertainty=None)
        store.finish_learning_trial(key, r)
    report = {"family": family, "comparisons": len(raw), "inputs": INPUT, "specs": specs, "results": results}
    (ROOT / f"report-{digest(report)}.json").write_text(json.dumps(report, sort_keys=True))
    print("report", digest(report), flush=True)
    publish(report)


def publish(report):
    from collections import Counter

    summary = Counter((report["specs"][k]["model"], v["reason"]) for k, v in report["results"].items())
    lines = [
        "# Phase 23 model report",
        "",
        "**Unvalidated: paper trading only**. No challenger enabled.",
        "",
        f"Family `{report['family']}` · [verified inputs](MODEL-COVERAGE.md) · [protocol](MODEL-DESIGN.md).",
        f"Local report SHA-256 `{digest(report)}`. {len(report['specs'])} registered trials, "
        f"{report['comparisons']} Holm comparisons including unavailable primary tests. "
        "Binance USD-M perpetuals. Nominal costs are 10 bp fees plus 2 bp slippage per side. "
        "Forecast losses are in target units. No trade return estimate or promotion is claimed.",
        "",
        "The early era ends before 1 March 2025 UTC. The later era runs from 1 November through "
        "11 December 2026 UTC. A coarser series with a failed parent check in a scoring window is "
        "ineligible. Rates observed later lack decision-time publication receipts. No forward evidence "
        "was inferred from replay. A missing paired comparison blocks enablement.",
        "",
        "| Disabled model | Trials | Reason |",
        "| --- | ---: | --- |",
    ]
    for (name, reason), n in sorted(summary.items()):
        lines.append(f"| {name} | {n} | {reason} |")
    lines += [
        "",
        "## Scored comparisons",
        "",
        "Baseline loss minus model loss, with paired 95% calendar-block intervals. "
        "Positive values favor the model. The local report retains fold effects and secondary checks.",
        "",
        "| Contract | Interval | Model / horizon | Reference | n | Baseline | Model | Difference [95%] | Holm p |",
        "| --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: |",
    ]
    for key, r in report["results"].items():
        s = report["specs"][key]
        for ref, t in r.get("tests", {}).items():
            lo, hi = t["interval"]
            lines.append(
                f"| {s['symbol']} | {s['timeframe']} | {s['model']} / {s['horizon']} | {ref} | "
                f"{t['n']} | {t['base']:.5g} | {t['model']:.5g} | {t['improvement']:.5g} "
                f"[{lo:.5g}, {hi:.5g}] | {t['adjusted']:.5g} |"
            )
    Path("docs/MODEL-REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def run():
    from insightaxis_api.ledger.store import LedgerStore

    store = LedgerStore(ROOT / "trials.sqlite")
    try:
        family, specs = register(store)
        print("Registered", len(specs), family, flush=True)
        index = prepare()
        for group in [("OLS", "ridge", "OU"), ("VAR", "ARIMA", "Kalman"), DAILY, PLAN + ("PCA",)]:
            subset = {k: s for k, s in specs.items() if s["model"] in group}
            subprocess.run(
                [sys.executable, __file__, "--worker"],
                input=json.dumps({"index": index, "specs": subset}).encode(),
                check=True,
            )
        finalize(store, family, specs)
    finally:
        store.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", action="store_true")
    if parser.parse_args().worker:
        worker(json.load(sys.stdin))
    else:
        run()
