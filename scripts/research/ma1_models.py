"""Phase 24 offline M-A1 jobs. The CLI works only with an exact pinned inventory."""

import os

for key in (
    "OPENBLAS_NUM_THREADS",
    "OMP_NUM_THREADS",
    "MKL_NUM_THREADS",
    "POLARS_MAX_THREADS",
):
    os.environ[key] = "1"
import json
import math
from pathlib import Path
import subprocess
import sys
import time
import numpy as np

from ma1_data import ROOT, SYMBOLS, TF, old
from ma1_inventory import CUTOFF
from ma1_barriers import empirical, known, opportunities, resolve
from model_trials import peak_mib, digest, file_digest
from model_metrics import DAY, decision
from model_walk import volatility, ratio_trial, hmm_trial
from quant_archive import INTERVALS
from publish_recovery import adjust
from recover_diagnostics import verified

PRIOR = "63d765011e8a4b523752c9b8d8188edd8e830c2786b4192409e057bd1506132f"
INVENTORY = "94dc3870801111ba126240e0c832aa2dd297f48b9819d66ab4f7ac746485b5f6"
DB = old.ROOT / "trials.sqlite"
GRID = ROOT / "ma1-grid.mjs"


def trials():
    for name in ("HAR", "GARCH", "GJR"):
        for s in SYMBOLS:
            for h in (1, 7):
                yield name, s, "1d", h, None, None
    for s in SYMBOLS:
        for tf in TF:
            for side in ("long", "short"):
                for rr in (1, 2) if tf in ("5m", "15m") else (2,):
                    yield "barrier", s, tf, 48, side, rr
    for name in (
        "MFE",
        "MAE",
        "Kalman",
        "HMM2",
        "HMM3",
        "OU",
        "PCA",
        "logistic",
        "boost",
    ):
        for s in (
            SYMBOLS[::2] if name == "OU" else SYMBOLS[:1] if name == "PCA" else SYMBOLS
        ):
            for tf in (
                ("1d",)
                if name.startswith("HMM")
                else ("4h",)
                if name in ("OU", "PCA")
                else TF
            ):
                yield (
                    name,
                    s,
                    tf,
                    48
                    if name in ("MFE", "MAE", "logistic", "boost")
                    else 6
                    if name == "OU"
                    else 1,
                    None,
                    None,
                )


def load_manifest():
    doc = json.loads((ROOT / f"inventory-{INVENTORY}.json").read_bytes())
    if digest(doc) != INVENTORY:
        raise ValueError("receipt inventory changed")
    return doc


def scope():
    base = Path(__file__).parent
    files = [
        *base.glob("ma1_*.py"),
        *base.glob("model_*.py"),
        base / "recover_diagnostics.py",
        base / "publish_recovery.py",
        base / "entry_grid.ts",
        Path("packages/agent/src/planEntries.ts"),
        Path("apps/api/src/insightaxis_api/ledger/perp_models.py"),
        Path("apps/api/src/insightaxis_api/ledger/resolve.py"),
        Path("docs/MODEL-DESIGN.md"),
        Path("apps/api/uv.lock"),
        Path("package-lock.json"),
    ]
    return dict(
        protocol="M-A1",
        parent=PRIOR,
        inputs=INVENTORY,
        code={str(f): file_digest(f) for f in files},
        seed=104729,
        fee=10,
        slip=2,
        embargo=7,
        cutoff=CUTOFF,
        scope=list(trials()),
        grid=file_digest(GRID),
    )


def jobs(family):
    result = {}
    for name, s, tf, h, side, rr in trials():
        width = max(120, math.ceil(36 * 49 * INTERVALS[tf] / DAY)) if h == 48 else 120
        spec = dict(
            model=name,
            symbol=s[:-4] + "/USDT:USDT",
            venue="binance",
            timeframe=tf,
            horizon=h,
            side=side,
            multiple=rr,
            width=width,
            stream="replay",
            era="development",
            family=family,
            validation_end=CUTOFF,
            boundaries=[CUTOFF - i * width * DAY for i in (3, 2, 1, 0)],
        )
        result[digest(spec)] = spec
    if len(result) != 191:
        raise ValueError("scope changed")
    return result


def series(doc, s, tf):
    path = ROOT / f"{s}-{tf}.bin"
    if file_digest(path) != doc[s]["files"][tf]:
        raise ValueError("price mismatch")
    data = np.memmap(path, mode="r", dtype="<f8").reshape(-1, 7)
    step = INTERVALS[tf]
    if data[-1, 0] + step != CUTOFF:
        raise ValueError("missing final candle")
    breaks = np.flatnonzero(np.diff(data[:, 0]) != step)
    return data[breaks[-1] + 1 :] if len(breaks) else data


def context(doc, s):
    path = ROOT / f"{s}-context.npz"
    if file_digest(path) != doc[s]["context"]:
        raise ValueError("context mismatch")
    with np.load(path) as f:
        return dict(f)


def classify(data, tf, ctx, kind, width):
    from model_plans import probability_trial
    import hashlib
    import talib
    from datetime import datetime, UTC

    step = INTERVALS[tf]
    start = CUTOFF - 3 * width * DAY
    # Even perfect fills cannot qualify a fold without this many independent observations.
    if len(ctx["oi"]) == 0 or ctx["oi"][0, 0] > start:
        raise ValueError("no pre-fold open interest")
    adx = talib.ADX(data[:, 2], data[:, 3], data[:, 4], 14)
    plus = talib.PLUS_DI(data[:, 2], data[:, 3], data[:, 4], 14)
    minus = talib.MINUS_DI(data[:, 2], data[:, 3], data[:, 4], 14)
    features = []
    labels = []
    times = []
    groups = {}
    eligible = [0, 0, 0]
    supported = [0, 0, 0]
    for row in opportunities(data, tf, ctx):
        i, t = row[:2]
        if i < 999:
            continue
        fold = (t - start) // (width * DAY)
        if t >= start and t + 49 * step > start + (fold + 1) * width * DAY:
            continue
        if t >= start:
            eligible[fold] += 1
        rate = known(ctx["events"], t, 8 * 3600000)
        oi = known(ctx["oi"], t, 300000)
        if rate is None or oi is None or not np.isfinite(adx[i]):
            continue
        seed = int.from_bytes(
            hashlib.sha256(data[i - 999 : i + 1].tobytes()).digest()[:4], "big"
        )
        sign = 1 if seed % 2 else -1
        multiple = 1 if tf in ("5m", "15m") and (seed // 2) % 2 else 2
        out = resolve(row, tf, "long" if sign > 0 else "short", multiple)
        if not out or out[4] is None or out[6]:
            continue
        close = data[i, 4]
        atr = row[3]
        recent = data[i - 19 : i + 1]
        if recent[:, 5].sum() <= 0:
            continue
        regime = np.sign(plus[i] - minus[i]) if adx[i] >= 25 else 0
        d = datetime.fromtimestamp(t / 1000, UTC)
        if t >= start:
            supported[fold] += 1
            groups.setdefault((d.year, d.month), []).append(len(labels))
        features.append(
            [
                multiple,
                1,
                0,
                0.0012 * (2 * close + sign * multiple * atr) / (multiple * atr),
                sign,
                sign * regime,
                sign * np.log(close / data[i - 20, 4]),
                np.std(np.diff(np.log(data[i - 20 : i + 1, 4]))),
                data[i, 5] / recent[:, 5].mean(),
                sign * (2 * recent[:, 6].sum() / recent[:, 5].sum() - 1),
                sign * rate,
                oi,
            ]
        )
        labels.append(out[1])
        times.append([data[i - 999, 0], t, t + 49 * step])
    if any(s < max(30, 0.9 * e) for s, e in zip(supported, eligible)):
        raise ValueError(
            f"comparable OI/funding outcomes {supported} of {eligible}, below support"
        )
    return probability_trial(
        np.asarray(features),
        np.asarray(labels),
        np.asarray(times),
        groups.values(),
        start,
        width,
        kind,
    )


def evaluate(spec, doc):
    name = spec["model"]
    tf = spec["timeframe"]
    h = spec["horizon"]
    s = spec["symbol"].split("/")[0] + "USDT"
    width = spec["width"]
    if name == "PCA":
        if any(len(series(doc, x, "4h")) < 360 * 6 + 540 for x in SYMBOLS):
            raise ValueError(
                "four required contracts lack simultaneous fit plus OOS history"
            )
        raise ValueError("point-in-time peer universe unavailable")
    data = series(doc, s, "5m" if name == "HAR" else tf)
    if name == "barrier":
        return empirical(
            data[-max(1000, 3 * width * DAY // INTERVALS[tf] + 1000) :],
            tf,
            context(doc, s),
            spec["side"],
            spec["multiple"],
            width,
        )
    step = 300000 if name == "HAR" else INTERVALS[tf]
    if len(data) * step < 3 * width * DAY:
        raise ValueError(
            f"{len(data) * step // DAY} continuous days, {3 * width} OOS days required"
        )
    if name in ("HAR", "GARCH", "GJR", "HMM2", "HMM3"):
        fine = series(doc, s, "5m")
        days = min(len(fine) // 288, len(data) if name != "HAR" else 1250, 1250)
        minimum = 360 + (
            400 if name == "HAR" else 374 if name.startswith("HMM") else 738
        )
        if days < minimum:
            raise ValueError(f"{days} checked days, short fit plus embargo and OOS")
        fine = fine[-days * 288 :]
        ts = fine[::288, 0].astype(np.int64)[1:]
        log = np.log(fine[:, 4])
        r = np.diff(log[287::288])
        rv = (np.diff(log[287:]) ** 2).reshape(-1, 288).sum(1)
        if name.startswith("HMM"):
            return hmm_trial(ts, r, rv, CUTOFF, int(name[-1]))
        return volatility(name, ts, r, rv, CUTOFF, h)
    if name == "OU":
        peer = series(doc, SYMBOLS[SYMBOLS.index(s) + 1], tf)
        n = min(len(data), len(peer))
        if n < 360 * 6 + 584:
            raise ValueError("short synchronized ratio")
        return ratio_trial(
            data[-n:, 0].astype(np.int64), np.log(data[-n:, 4] / peer[-n:, 4]), CUTOFF
        )
    if name == "Kalman":
        if len(data) < 360 * DAY // step + 1006 + 13 * DAY // step:
            raise ValueError("short Kalman fit")
        return kalman(data[-(380 * DAY // step + 1500) :], step)
    if name in ("logistic", "boost"):
        return classify(data[-600 * DAY // step :], tf, context(doc, s), name, width)
    if name in ("MFE", "MAE"):
        import model_plans as mp
        import types

        if len(data) < 3 * width * DAY // step + 300 * 49 + 2000:
            raise ValueError("short excursion training before first block")
        rows = mp.entry_rows(data[-(3 * width * DAY // step + 60000) :], GRID)
        crossed = []

        def rearranged(*args):
            pred = mp.quantiles(*args)
            crossed.append(int((np.diff(pred, axis=1) < 0).any(axis=1).sum()))
            return np.sort(pred, axis=1)

        fit = types.FunctionType(
            mp.excursion_trial.__code__, dict(vars(mp), quantiles=rearranged)
        )
        return fit(rows, int(name == "MAE"), CUTOFF, width) | {
            "raw_crossings": sum(crossed)
        }
    raise ValueError("unknown study")


def kalman(data, step):
    import talib
    from recover_diagnostics import fit_week
    from model_walk import origins, compare

    ts = data[:, 0].astype(np.int64)
    x = np.log(data[:, 4])
    ema = talib.EMA(x, 20)
    hma = talib.WMA(2 * talib.WMA(x, 10) - talib.WMA(x, 20), 4)
    rows = []
    for origin, i in origins(ts, CUTOFF, 1):
        begin = origin - 7 * DAY // step - 5 - 1000
        if begin < 1:
            raise ValueError("short Kalman training")
        f, level, meta = fit_week(
            "Kalman", x[begin : i[-1]], i[0] - begin, i[-1] - begin
        )
        rows.append(
            np.column_stack([i, x[i], f, ema[i - 1], hma[i - 1], level, x[i - 1]])
        )
    a = np.concatenate(rows)
    days = (ts[a[:, 0].astype(int)] - CUTOFF) // DAY + 360

    def lag(y):
        change, raw = np.diff(y), np.diff(a[:, 6])
        corr = [
            np.corrcoef(change[10:], raw[10 - j : len(raw) - j])[0, 1]
            for j in range(11)
        ]
        if not np.isfinite(corr).all():
            raise ValueError("undefined lag")
        return int(np.argmax(corr))

    result = compare(
        days, a[:, 1], a[:, 2], {"EMA": a[:, 3], "HMA": a[:, 4]}, "MSE", 1 - 0.98**2
    )
    result["lag"] = [lag(a[:, k]) for k in (5, 3, 4)]
    result["tracking"] = [
        float(np.mean((a[:, k] - a[:, 6]) ** 2) ** 0.5) for k in (5, 3, 4)
    ]
    result["guard"] = all(
        result[k][0] <= min(result[k][1:]) for k in ("lag", "tracking")
    )
    return result


def worker(keys):
    import sqlite3

    doc = load_manifest()
    family = digest(scope())
    specs = jobs(family)
    with sqlite3.connect(DB.resolve().as_uri() + "?mode=ro", uri=True) as db:
        for key in keys:
            s = specs[key]
            rec = db.execute(
                "SELECT request FROM learning_trials_v1 WHERE id=?", (key,)
            ).fetchone()
            if not rec or json.loads(rec[0]) != s:
                raise ValueError("unregistered")
            path = ROOT / f"score-{key}.json"
            if path.exists():
                continue
            start = time.monotonic()
            try:
                result = evaluate(s, doc)
                json.dumps(result, allow_nan=False)
            except (
                ValueError,
                RuntimeError,
                np.linalg.LinAlgError,
                IndexError,
                FloatingPointError,
            ) as error:
                result = {"reason": str(error)[:140]}
            peak = peak_mib()
            if peak > 256:
                result = {"reason": "memory limit"}
            result.update(
                peak=peak, seconds=round(time.monotonic() - start, 3), trial=key
            )
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(result, allow_nan=False))
            tmp.replace(path)
            print(
                s["model"],
                s["symbol"],
                s["timeframe"],
                result.get("reason", "scored"),
                peak,
                flush=True,
            )


def run():
    from insightaxis_api.ledger.store import LedgerStore

    load_manifest()
    subprocess.run(["node", "scripts/research/bundle_grid.mjs", str(GRID)], check=True)
    manifest = scope()
    family = digest(manifest)
    specs = jobs(family)
    store = LedgerStore(DB)
    try:
        prior = verified(f"report-{PRIOR}.json", PRIOR)
        ids = {r["id"] for r in store.learning_trials(1000)["trials"]}
        if ids - set(prior["specs"]) - set(specs) or not set(prior["specs"]) <= ids:
            raise ValueError("registry cap or parent mismatch")
        (ROOT / f"family-{family}.json").write_text(
            json.dumps(manifest, sort_keys=True)
        )
        for key, s in specs.items():
            store.register_learning_trial(key, s)
        print("registered", family, len(specs), flush=True)
        for name in dict.fromkeys(s["model"] for s in specs.values()):
            batch = [
                k
                for k, s in specs.items()
                if s["model"] == name and not (ROOT / f"score-{k}.json").exists()
            ]
            if batch:
                subprocess.run(
                    [sys.executable, __file__, "--worker", *batch],
                    check=True,
                    timeout=900,
                )
    finally:
        store.close()


if __name__ == "__main__":
    worker(sys.argv[2:]) if sys.argv[1:2] == ["--worker"] else run()
