"""Restricted numerical correction for the four failed 5m price diagnostics.

Keep the original runner and score files immutable. The worker can only consume
registered jobs against the fixed pre-March-2025 5m receipt chain.
"""

import json
import sqlite3
import subprocess
import sys
import time
from datetime import date
from pathlib import Path

from model_trials import INPUT, ROOT, digest, file_digest, peak_mib
from model_metrics import DAY
from model_walk import compare, origins
import numpy as np

PARENT = "e165dfb6c3c4d0724764625967428dcfced39d1cd77cfa04cf1e9ad8cb2f4af6"
END = 1740787200000
STEP = 300000
ASSETS = ("BTCUSDT", "ETHUSDT")
REASONS = {"ARIMA": "ARIMA convergence or roots", "Kalman": "Kalman nonconvergence"}


def verified(filename, sha):
    obj = json.loads((ROOT / filename).read_bytes())
    if digest(obj) != sha:
        raise ValueError("digest mismatch")
    return obj


def parent():
    data = verified(f"report-{PARENT}.json", PARENT)
    if data["inputs"] != INPUT or len(data["results"]) != 432:
        raise ValueError("unexpected parent")
    return data


def eligible(spec, result):
    return (
        spec["symbol"] in ("BTC/USDT:USDT", "ETH/USDT:USDT")
        and spec["era"] == "early"
        and spec["timeframe"] == "5m"
        and spec["stream"] == "replay"
        and spec["horizon"] == 1
        and spec["validation_end"] == END
        and spec["width"] == 120
        and spec["boundaries"] == [END - k * 120 * DAY for k in (3, 2, 1, 0)]
        and spec["model"] in REASONS
        and result.get("reason") == REASONS[spec["model"]]
        and not result.get("tests")
    )


def closes(asset):
    from perp_archive import plan, validated
    from perp_coverage import read

    if asset not in ASSETS:
        raise ValueError("wrong asset")
    manifest = verified(f"inputs-{INPUT}.json", INPUT)
    parts = {
        m["start"]: m for m in manifest if m.get("symbol") == asset and "accepted" in m
    }
    chunks = []
    for p in plan(asset, date(2025, 3, 1), "5m"):
        if p.end <= date(2023, 7, 1):
            continue
        record = parts[str(p.start)]
        receipt = validated(p)
        if (
            "5m" not in record["accepted"]
            or digest(receipt) != record["parents"]["5m"]
            or record["end"] != str(p.end)
        ):
            raise ValueError("changed 5m parent")
        chunks.append(np.asarray(read(p, receipt), dtype="<f8")[:, [0, 4]])
    a = np.concatenate(chunks)[-600 * 288 :]
    if (
        not np.array_equal(a[:, 0], np.arange(END - 600 * DAY, END, STEP))
        or not np.isfinite(a).all()
        or min(a[:, 1]) <= 0
    ):
        raise ValueError("invalid price grid")
    return np.ascontiguousarray(a)


def schedule(data, hashes):
    selected = sorted(
        k for k, s in data["specs"].items() if eligible(s, data["results"][k])
    )
    if len(selected) != 4 or set(hashes) != set(ASSETS):
        raise ValueError("unexpected correction set")
    base = Path(__file__).parent
    scope = dict(
        parent=PARENT,
        input=INPUT,
        prices=hashes,
        attempts=selected,
        optimizer="Powell, maxiter 300, train only location and SD, exact diffuse local trend",
        code={
            f.name: file_digest(f)
            for f in [
                Path(__file__),
                base / "model_trials.py",
                base / "model_walk.py",
                base / "model_metrics.py",
                base / "perp_archive.py",
                base / "perp_coverage.py",
                Path("docs/MODEL-DESIGN.md"),
                Path("apps/api/uv.lock"),
                Path("package-lock.json"),
            ]
        },
    )
    family = digest(scope)
    jobs = {}
    for k in selected:
        spec = dict(data["specs"][k], family=family, corrects=k)
        jobs[digest(spec)] = spec
    return scope, jobs


def fit_week(name, x, first, last):
    # x starts at the training window. [first,last] are prediction indices.
    from statsmodels.tsa.arima.model import ARIMA
    from statsmodels.tsa.statespace.structural import UnobservedComponents

    started = time.monotonic()
    train = x[:1000]
    center, scale = train.mean(), train.std()
    if not (len(train) == 1000 and first >= 1000 and np.isfinite(scale) and scale > 0):
        raise ValueError("invalid training scale")
    z = (x[:last] - center) / scale
    opts = dict(method="powell", maxiter=300, disp=False)
    if name == "ARIMA":
        model = ARIMA(z[:1000], order=(1, 0, 1), trend="c")
        fit = model.fit(method_kwargs=opts)
    else:
        model = UnobservedComponents(
            z[:1000], level="local linear trend", use_exact_diffuse=True
        )
        fit = model.fit(**opts)
    if (
        not fit.mle_retvals["converged"]
        or not np.isfinite(fit.params).all()
        or not np.isfinite(fit.llf)
    ):
        raise ValueError("nonconvergence")
    if name == "ARIMA":
        roots = np.r_[fit.arroots, fit.maroots]
        if not np.isfinite(roots).all() or np.any(abs(roots) <= 1):
            raise ValueError("ARIMA roots")
    # Only forward filtering. Observation last is never passed to the model.
    applied = model.clone(z).filter(fit.params)
    if name == "ARIMA":
        forecast = np.r_[applied.forecasts[0, first:last], applied.forecast(1)]
        level = None
    else:
        cov = applied.filtered_state_cov[:, :, first - 1 : last].transpose(2, 0, 1)
        if (
            not np.isfinite(cov).all()
            or np.any(np.linalg.matrix_rank(cov) < 2)
            or np.any(np.linalg.eigvalsh(cov) <= 0)
        ):
            raise ValueError("singular covariance")
        state = applied.filtered_state[:, first - 1 : last]
        forecast = state.sum(0)
        level = state[0] * scale + center
    elapsed = time.monotonic() - started
    if elapsed > (15 if name == "ARIMA" else 20) or not np.isfinite(forecast).all():
        raise ValueError("budget or nonfinite forecast")
    return (
        forecast * scale + center,
        level,
        dict(scale=float(scale), center=float(center), seconds=round(elapsed, 4)),
    )


def score(name, data, history):
    from talib import EMA, WMA

    ts = data[:, 0].astype(np.int64)
    log = np.log(data[:, 1])
    x = np.diff(log, prepend=np.nan) if name == "ARIMA" else log
    ema = EMA(log, 20)
    hma = WMA(2 * WMA(log, 10) - WMA(log, 20), 4)
    rows = []
    for origin, i in origins(ts, END, 1):
        stop = origin - 7 * 288 - 5
        begin = stop - 1000
        record = dict(
            first_input_at=int(ts[begin - int(name == "ARIMA")]),
            fit_end=int(ts[stop]),
            first_decision=int(ts[i[0]]),
            last_label=int(ts[i[-1]]) + STEP,
            n=len(i),
        )
        history.append(record)
        if begin < 6 or ts[stop] > ts[i[0] - 5] - 7 * DAY:
            raise ValueError("embargo")
        f, level, meta = fit_week(name, x[begin : i[-1]], i[0] - begin, i[-1] - begin)
        record.update(meta)
        if name == "ARIMA":
            rows.append(
                np.column_stack(
                    [
                        i,
                        x[i],
                        f,
                        np.zeros(len(i)),
                        np.full(len(i), x[begin:stop].mean()),
                    ]
                )
            )
        else:
            rows.append(
                np.column_stack([i, x[i], f, ema[i - 1], hma[i - 1], level, x[i - 1]])
            )
    a = np.concatenate(rows)
    if not np.array_equal(
        ts[a[:, 0].astype(int)], np.arange(END - 360 * DAY, END, STEP)
    ):
        raise ValueError("incomplete predictions")
    day = (ts[a[:, 0].astype(int)] - END) // DAY + 360
    if name == "ARIMA":
        return compare(
            day, a[:, 1], a[:, 2], {"zero": a[:, 3], "mean": a[:, 4]}, "MAE", 0.02
        )

    def lag(y):
        change, raw = np.diff(y), np.diff(a[:, 6])
        corrs = [
            np.corrcoef(change[10:], raw[10 - j : len(raw) - j])[0, 1]
            for j in range(11)
        ]
        if not np.isfinite(corrs).all():
            raise ValueError("undefined lag")
        return int(np.argmax(corrs))

    result = compare(
        day, a[:, 1], a[:, 2], {"EMA": a[:, 3], "HMA": a[:, 4]}, "MSE", 1 - 0.98**2
    )
    result["lag"] = [lag(a[:, k]) for k in (5, 3, 4)]
    result["tracking"] = [
        float(np.mean((a[:, k] - a[:, 6]) ** 2) ** 0.5) for k in (5, 3, 4)
    ]
    result["guard"] = all(
        result[k][0] <= min(result[k][1:]) for k in ("lag", "tracking")
    )
    return result


def worker(key):

    with sqlite3.connect(
        (ROOT / "trials.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    ) as db:
        spec = json.loads(
            db.execute(
                "SELECT request FROM learning_trials_v1 WHERE id=?", (key,)
            ).fetchone()[0]
        )
    scope = verified("family-" + spec["family"] + ".json", spec["family"])
    expected, jobs = schedule(parent(), scope["prices"])
    if expected != scope or jobs.get(key) != spec:
        raise ValueError("unregistered scope")
    asset = spec["symbol"].split("/")[0] + "USDT"
    path = ROOT / f"early-{asset}-{scope['prices'][asset]}.bin"
    if file_digest(path) != scope["prices"][asset]:
        raise ValueError("changed prices")
    data = np.fromfile(path, dtype="<f8").reshape(-1, 2)
    if not np.array_equal(data[:, 0], np.arange(END - 600 * DAY, END, STEP)):
        raise ValueError("unexpected timestamps")
    # Load numerical libraries before measuring the worker's incremental allocation.
    import statsmodels.tsa.arima.model  # noqa: F401
    import statsmodels.tsa.statespace.structural  # noqa: F401
    import talib  # noqa: F401

    baseline = peak_mib()
    history = []
    started = time.monotonic()
    try:
        result = score(spec["model"], data, history)
    except (ValueError, FloatingPointError, np.linalg.LinAlgError) as exc:
        result = {"reason": str(exc)[:100]}
    peak = peak_mib()
    if peak > 256 or peak - baseline > 128:
        result = {"reason": "worker memory limit"}
    result.update(
        worker_peak_mib=peak,
        baseline_mib=baseline,
        refits=history,
        seconds=round(time.monotonic() - started, 2),
    )
    tmp = ROOT / f"score-{key}.tmp"
    tmp.write_text(json.dumps(result, allow_nan=False))
    tmp.replace(tmp.with_suffix(".json"))
    print(
        spec["symbol"],
        spec["model"],
        result.get("reason", "scored"),
        len(history),
        peak,
        flush=True,
    )


def run():
    import hashlib
    from insightaxis_api.ledger.store import LedgerStore

    data = parent()
    hashes = {}
    for asset in ASSETS:
        prices = closes(asset)
        sha = hashlib.sha256(prices.tobytes()).hexdigest()
        prices.tofile(ROOT / f"early-{asset}-{sha}.bin")
        hashes[asset] = sha
    scope, jobs = schedule(data, hashes)
    family = digest(scope)
    store = LedgerStore(ROOT / "trials.sqlite")
    try:
        if any(
            (store.learning_trial(k) or [None])[0] != s
            for k, s in data["specs"].items()
        ):
            raise ValueError("parent registry incomplete")
        (ROOT / f"family-{family}.json").write_text(json.dumps(scope, sort_keys=True))
        for k, s in jobs.items():
            store.register_learning_trial(k, s)
        print("Registered", family, flush=True)
        for k in jobs:
            if not (ROOT / f"score-{k}.json").exists():
                subprocess.run(
                    [sys.executable, __file__, "--worker", k], check=True, timeout=900
                )
    finally:
        store.close()


if __name__ == "__main__":
    worker(sys.argv[2]) if sys.argv[1:2] == ["--worker"] else run()
