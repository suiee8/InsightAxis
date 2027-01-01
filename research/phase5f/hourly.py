"""Phase 5F matched repricing refit. Run each market/horizon walk independently, then pool by calendar."""

import io
import json
import sys
import zipfile
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

HERE = Path(__file__).resolve().parent
from calibration import Calibration

LOCAL = HERE / "local" / "extra"
sys.path.insert(0, str(HERE.parent / "phase5"))
import replay_source as b

ZIP = b.ROOT / "drive-download-20261231T213026Z-1-001.zip"
PREFIX = {"phase5": "Phase5-20261231-192139/", "phase5b": "Phase5B-20261231-195259/"}
MANIFEST = {
    k: json.loads((HERE.parent / k / "manifest.json").read_bytes()) for k in PREFIX
}
FIELDS = [f"x{i}" for i in range(31)]
RISK = [f"r{i}" for i in range(10)]


def read(z, key, phase="phase5"):
    raw = z.read(PREFIX[phase] + key)
    assert b.digest(raw) == MANIFEST[phase][key]
    return pd.read_parquet(io.BytesIO(raw))


def risk_forecast(history, x, h):
    X = np.concatenate([u[0] for u in history])
    Y = np.concatenate([u[1] for u in history], axis=1)
    if h != 1440:
        return b.risk_fit(X, Y, x)[1]
    har = lambda a: np.column_stack([np.ones(len(a)), a[:, :3]])
    beta = np.linalg.lstsq(har(X), np.log(np.maximum(Y, 0.1)).T, rcond=None)[0]
    return np.maximum(0.1, np.exp((har(x) @ beta).T))


def regime(rv, x, barrier):
    agreement = np.abs(x[:, 1:6].sum(1)) >= 3
    assert np.isfinite(rv).all() and (barrier >= 18).all()
    return (rv >= 2 * barrier).astype(int) * 2 + agreement


def decide(prob, group, barrier, book):
    # Each book contains only completed prior months in this permutation.
    n, hit, timeout, tie, fee, nfee = book[
        np.arange(len(book))[:, None], group
    ].transpose(2, 0, 1)
    mass = prob[:, :, 1:].sum(2)
    touch = (hit + 50 * mass) / (n + 50)
    directional = (prob[:, :, 2] - prob[:, :, 1]) / np.maximum(mass, 1e-12)
    flat = (1 - touch) / (n - hit + 50)
    carry = fee / (nfee + 50)
    move = barrier * (touch * directional + flat * timeout) - carry
    friction = 12 + barrier * flat * tie
    long = move - friction
    short = -move - friction
    assert np.isfinite(long).all() and np.isfinite(short).all()
    return np.sign(move).astype(np.int8) * (np.abs(move) > friction), long, short, touch


def settle(book, group, d, ix):
    def select(k):
        return d[k].to_numpy()[ix]

    f = select("funding")
    known = np.isfinite(f)
    cols = [
        np.ones_like(f),
        select("y") != 0,
        np.where(select("timeout"), select("ret") / select("barrier"), 0),
        select("tie"),
        np.where(known, f, 0),
        known,
    ]
    for j in range(4):
        take = group == j
        for k, v in enumerate(cols):
            book[:, j, k] += (v * take).sum(1)


def walk(job):
    s, h, start, count = job
    b.R = count + 1
    b.SEED = 551906
    state = b.fresh()
    book = np.zeros((b.R, 4, 6))
    hist = deque(maxlen=6)
    mapper = Calibration(b.R)
    sums = np.zeros((b.R, 3))
    rows = []
    folds = []
    key = f"{s}-{h}"
    with threadpool_limits(limits=1), zipfile.ZipFile(ZIP) as z:
        for file in sorted(
            i for i in MANIFEST["phase5"] if i.startswith("training/" + s)
        ):
            name = file.split("/")[1]
            mo = name[8:15]
            panel = read(z, file)
            d = panel[panel.h == h].reset_index(drop=True)
            if d.empty:
                continue
            a = b.start(mo + "-01")
            t = d.t.to_numpy()
            assert (
                t.min() >= a + 60 + h
                and t.max() + h <= b.STOP
                and (np.diff(t) >= h).all()
            )
            orders, _ = b.orders(t, a)
            ids = np.random.default_rng([b.SEED, a]).integers(120, size=start + count)[
                start:
            ]
            ix = orders[np.r_[0, ids]]
            x = d[FIELDS].to_numpy(np.float32)
            p = dict(
                t=t, x=x, code=d.code.to_numpy(int), y=d.y.to_numpy(np.int8)[ix], mo=mo
            )
            good = d.realized_bp.notna().to_numpy()
            rx = d[RISK].to_numpy(float)[good]
            assert np.isfinite(rx).all()
            if hist:
                assert good.all()
                last = hist[-1][2]
                b.release(last, t[0], h)
                forecast = risk_forecast(hist, rx, h)
                barrier = d.barrier.to_numpy()
                group = regime(forecast, x, barrier)
                if len(state["prior"]) == 3:
                    train, cal, tune = state["prior"]
                    for left, right in [(train, cal), (cal, tune), (tune, p)]:
                        b.release(left["t"][-1] + h, right["t"][0], h)
                    beta = train["after"]
                    scale, loss = b.calibrate(beta, cal)
                    prob = b.prob(
                        b.logits(beta, x).astype(float) * scale[:, None, None]
                    )
                    side, long, short, touch = decide(prob, group, barrier, book)
                    # Verify the previously released forecasts on the entire test grid.
                    ref = read(z, "predictions/" + name)
                    ref = ref[ref.h == h].reset_index(drop=True)
                    np.testing.assert_array_equal(t, ref.t)
                    np.testing.assert_allclose(
                        prob[0], ref[["p_flat", "p_down", "p_up"]], rtol=1e-5, atol=1e-6
                    )
                    np.testing.assert_allclose(
                        forecast[0],
                        ref.har_bp if h == 1440 else ref.lgb_bp,
                        rtol=1e-5,
                        atol=1e-6,
                    )
                    original = side
                    side, keys, est = mapper.forecast(long, short)
                    terms = b.rankpay(d, ix)
                    mapper.update(keys, terms)
                    sums[:, 0] += b.value(side, terms).sum(1)
                    sums[:, 1] += terms[2].sum(1)
                    sums[:, 2] += ((side != 0) & terms[2]).sum(1)
                    ref = ref.rename(columns={"selective": "original60"})
                    rows.append(
                        ref.assign(
                            selective=side[0],
                            frozen5E=original[0],
                            cal_long=est[0][0],
                            cal_short=est[1][0],
                            long_bp=long[0],
                            short_bp=short[0],
                            touch=touch[0],
                            regime=group[0],
                            forecast_bp=forecast[0],
                            call=t - 60,
                        )
                    )
                    folds.append(
                        dict(
                            market=s,
                            h=h,
                            test=mo,
                            fit=train["mo"],
                            cal=cal["mo"],
                            prior=tune["mo"],
                            fit_end=train["t"][-1] + h,
                            cal_call=cal["t"][0] - 60,
                            cal_end=cal["t"][-1] + h,
                            prior_call=tune["t"][0] - 60,
                            last_deadline=last,
                            first_call=t[0] - 60,
                            rows=len(t),
                            scale=scale[0],
                            risk_months=len(hist),
                            book_n=book[0, :, 0].sum(),
                        )
                    )
                settle(book, group, d, ix)
            if good.any():
                order, _ = b.orders(t[good], a)
                hist.append(
                    (
                        rx,
                        d.realized_bp.to_numpy()[good][order[np.r_[0, ids]]],
                        t[good][-1] + h,
                    )
                )
            b.advance(state, p)
        out = pd.concat(rows, ignore_index=True)
        other = pd.concat(
            [
                read(z, k, "phase5b")
                for k in MANIFEST["phase5b"]
                if k.startswith("predictions/" + key + "-")
            ]
        ).sort_values("t")
        np.testing.assert_array_equal(out.t, other.t)
        for k in ["Logistic_adaptive", "LightGBM_adaptive"]:
            out[k] = other[k].to_numpy()
    if start == 0:
        out.to_parquet(LOCAL / (key + ".parquet"), index=False, compression="zstd")
        pd.DataFrame(folds).to_csv(LOCAL / (key + ".csv"), index=False)
    pd.DataFrame(
        dict(
            market=s,
            h=h,
            lead=60,
            run=np.r_[0, np.arange(start + 1, start + count + 1)],
            net=sums[:, 0],
            known=sums[:, 1],
            priced=sums[:, 2],
        )
    ).to_csv(LOCAL / f"null-{start}-{key}.csv", index=False)
    print("Verified", key, len(rows), len(out), flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    reg = pd.read_csv(HERE / "registration-extra.csv")
    assert (
        len(reg) == 10
        and reg.plan_sha256.eq(
            b.digest((HERE / "recalibration-plan.txt").read_bytes())
        ).all()
    )
    LOCAL.mkdir(exist_ok=True)
    start, count = map(int, sys.argv[1:]) if len(sys.argv) > 1 else (0, 199)
    assert 0 <= start < start + count <= 6999
    jobs = [(s, h, start, count) for h in (60,) for s in b.MARKETS]
    with ProcessPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(walk, j) for j in jobs]
        for task in futures:
            task.result()
    pd.concat(
        [pd.read_csv(LOCAL / f"null-{start}-{s}-{h}.csv") for s, h, _, _ in jobs]
    ).to_csv(HERE / f"extra-null-{start}-60.csv", index=False)
    if start == 0:
        pd.concat([pd.read_csv(LOCAL / f"{s}-{h}.csv") for s, h, _, _ in jobs]).to_csv(
            HERE / "extra-folds.csv", index=False
        )
