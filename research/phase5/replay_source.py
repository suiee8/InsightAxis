"""Offline observed path from the Phase 5 Colab notebook. No placebo refitting."""

# 1 · Phase 5 preregistration and storage boundaries
# Run against downloaded historical archives only.
import io
import json
import sys
import time as clock
import zipfile
from collections import defaultdict, deque
from hashlib import sha256
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import expit
from threadpoolctl import threadpool_limits

ROOT = (
    Path(sys.argv[1])
    if __name__ == "__main__" and len(sys.argv) > 1
    else Path.home() / "Downloads"
)
P2 = ROOT / "Phase2-20261231-185607.zip"
P3 = ROOT / "Phase3-20261231-185613.zip"
MARKETS = ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]
H = [60, 240, 1440]
SEED = 519713
R = 1
BAS = ["majority", "up", "previous", "momentum4", "logit", "down", "cash"]
start = lambda date: int(pd.Timestamp(date, tz="UTC").timestamp() // 60)
STOP = start("2026-12-31")

digest = lambda b: sha256(b).hexdigest()
TEMP = np.array([1.0, 0.5, 0.75, 1.25, 1.5, 2.0], dtype="float32")
CUT = np.array([1.01, 0.8, 0.7, 0.6, 0.55, 0.5, 0.45, 0.4, 0.0])
MODELS = ["selective", "ungated"] + BAS
FAMILY = [
    (track, s, h)
    for track in ["direction", "risk"]
    for s in MARKETS + ["ALL"]
    for h in H
]


class Source:
    def __init__(self, path):
        assert path in (P2, P3)
        self.z = zipfile.ZipFile(path, "r")
        self.m = json.loads(self.z.read("manifest.json"))
        assert len(self.z.namelist()) == len(set(self.z.namelist()))
        if path == P3:
            assert self.z.read("phase2.txt").decode() == "Phase2-20261231-182819"

    def parquet(self, name):
        assert name.endswith(".parquet") and name in self.m
        b = self.z.read(name)
        assert digest(b) == self.m[name], name
        receipts[name] = self.m[name]
        return pd.read_parquet(io.BytesIO(b))


from itertools import permutations

X = np.column_stack(
    [np.ones(32), 2 * ((np.arange(32)[:, None] >> np.arange(5)) & 1) - 1]
)
PEN = np.diag([1.0, 10.0, 10.0, 10.0, 10.0, 10.0])
CL = np.array([0, -1, 1], dtype=np.int8)
PERMS = list(permutations(range(5)))


def fit(n, u):
    assert (u >= 0).all() and (u <= n).all()
    b = np.zeros((len(u), 6))
    for _ in range(32):
        p = expit(b @ X.T)
        grad = (p * n - u) @ X + b @ PEN
        if abs(grad).max() < 1e-7:
            return p
        hess = X.T @ ((n * p * (1 - p))[:, :, None] * X) + PEN
        d = np.linalg.solve(hess, grad[:, :, None])[:, :, 0]
        b -= d / np.maximum(1, abs(d @ X.T).max(1, keepdims=True) / 2)
    raise ArithmeticError("Logistic convergence")


def orders(t, a):
    groups = [np.flatnonzero((t - a) // 10080 == j) for j in range(5)]
    ids = np.r_[0, np.random.default_rng([SEED, a]).integers(120, size=R - 1)]
    perm = np.stack([np.concatenate([groups[j] for j in p]) for p in PERMS])
    assert np.array_equal(perm[0], np.arange(len(t)))
    return perm, ids


def holm(p):
    seq = np.argsort(p)
    adj = np.empty(len(p))
    adj[seq] = np.minimum(
        1, np.maximum.accumulate(np.asarray(p)[seq] * np.arange(len(p), 0, -1))
    )
    return adj


# 2 · Historical month readers, feature and label boundaries
W = [1440, 7200, 31680, 60, 240, 720]


def risk_inputs(g, t, h):
    i = t - 60 - int(g.index[0])
    assert i.min() >= max(W) and i.max() <= len(g)
    op, cl, hi, lo = g[["open", "close", "high", "low"]].to_numpy(float).T
    minute = np.log(cl / op) * 1e4
    cs = np.r_[0, np.nancumsum(minute**2)]
    bad = np.r_[0, np.cumsum(~np.isfinite(minute))]
    assert (bad[i] == bad[i - max(W)]).all()
    # Difference of two prefix sums, both ending at or before call time.
    v = [np.sqrt(np.maximum(0, cs[i] - cs[i - w]) * h / w) for w in W]
    angle = t % 1440 * (2 * np.pi / 1440)
    span = (
        np.log(
            pd.Series(hi).rolling(60).max().to_numpy()[i - 1]
            / pd.Series(lo).rolling(60).min().to_numpy()[i - 1]
        )
        * 1e4
    )
    return np.column_stack(
        [
            np.log(np.maximum(0.1, np.stack(v, axis=1))),
            np.cos(angle),
            np.sin(angle),
            ((t // 1440 + 3) % 7 >= 5).astype(float),
            np.log(np.maximum(span, 0.1)),
        ]
    )


def realized(g, t, h):
    j = t - int(g.index[0])
    assert j.min() >= 0 and (j + h).max() <= len(g)
    a = np.log(g.close.to_numpy() / g.open.to_numpy()) * 1e4
    rv = np.sqrt((a[j[:, None] + np.arange(h)] ** 2).sum(1))
    assert np.isfinite(rv).all()
    return rv


def direction_inputs(g, t, h, f):
    idx = t - 60 - g.index[0]
    assert idx.min() >= max(720, 30 * h)
    bad = np.r_[0, np.cumsum(g.active.to_numpy(float) != 1)]
    assert (bad[idx] == bad[idx - 720]).all()
    code = (
        g.close.to_numpy()[idx - 1, None]
        > g.open.to_numpy()[idx[:, None] - np.array([60, 120, 240, 480, 720])]
    ) @ (1 << np.arange(5))
    x = f[["x" + str(j) for j in range(31)]].to_numpy(np.float32)
    assert np.isfinite(x).all() and np.max(abs(x)) <= 3
    np.testing.assert_array_equal(x[:, :6], X[code])
    return x, code


def partition(s, mo, a, b, h, g, z, f):
    take = (z.h == h) & (z.t % h == 0) & (z.t >= a + 60 + h)
    if not take.any():
        return None
    d = z.loc[take].reset_index(drop=True)
    f = f.loc[take].reset_index(drop=True)
    t = d.t.to_numpy(int)
    assert (np.diff(t) >= h).all() and t[-1] + h <= b <= STOP
    assert (
        np.array_equal(d.y.eq(0), d.tie | d.timeout) and d.elapsed.between(1, h).all()
    )
    x, code = direction_inputs(g, t, h, f)
    np.testing.assert_array_equal(code, d.code)
    # 22 full days are required only for HAR and trees.
    valid = t - 60 - g.index[0] >= max(W)
    rvx = np.full((len(t), 10), np.nan)
    rvy = np.full(len(t), np.nan)
    if valid.any():
        rvx[valid] = risk_inputs(g, t[valid], h)
        rvy[valid] = realized(g, t[valid], h)
        assert np.isfinite(rvx[valid]).all()
    j = len(t) // 2
    cut = t[j] - 60
    alt = g.copy()
    alt.loc[cut:, ["open", "close", "low", "high"]] = [1.0, 56.0, 0.2, 72.0]
    alt.loc[cut:, "active"] = False
    other = f.copy()
    other.loc[j + 1 :, ["x" + str(k) for k in range(31)]] = 99.0
    xx, cc = direction_inputs(alt, t[: j + 1], h, other.iloc[: j + 1])
    np.testing.assert_array_equal(xx, x[: j + 1])
    np.testing.assert_array_equal(cc, code[: j + 1])
    if valid[j]:
        np.testing.assert_array_equal(risk_inputs(alt, t[j : j + 1], h), rvx[j : j + 1])
    if valid.any() and not valid[j]:
        p = int(np.flatnonzero(valid)[0])
        alt = g.copy()
        alt.loc[t[p] - 60 :, ["open", "close"]] = [0.3, 100.0]
        np.testing.assert_array_equal(risk_inputs(alt, t[p : p + 1], h), rvx[p : p + 1])
    # Check the prior 30 completed returns and original barrier exactly.
    idx = t - 60 - g.index[0]
    st = idx[:, None] - h * np.arange(1, 31)
    sig = (g.close.to_numpy()[st + h - 1] / g.open.to_numpy()[st] - 1).std(1, ddof=1)
    np.testing.assert_allclose(d.barrier, np.maximum(18.0, 5000 * sig), atol=1e-7)
    audit.append(
        dict(
            market=s,
            month=mo,
            h=h,
            rows=len(t),
            risk_rows=int(valid.sum()),
            future_shock=True,
            alignment=True,
        )
    )
    perm, ids = orders(t, a)
    ix = perm[ids]
    return dict(
        d=d,
        t=t,
        x=x,
        code=code,
        rvx=rvx,
        rvy=rvy,
        valid=valid,
        a=a,
        b=b,
        mo=mo,
        y=d.y.to_numpy(np.int8)[ix],
        ix=ix,
        s=s,
        h=h,
    )


def release(deadline, first, h):
    if deadline + h > first - 60:
        raise ValueError("Insufficient horizon embargo")


def rankpay(d, ix):
    r = d.ret.to_numpy()[ix]
    f = d.funding.to_numpy()[ix]
    tie = d.tie.to_numpy()[ix]
    known = np.isfinite(f)
    return (
        np.where(known, np.where(tie, 0.0, r) - f, 0.0),
        np.where(known, -12.0 - np.where(tie, d.barrier.to_numpy()[ix], 0.0), 0.0),
        known,
    )


def value(v, terms):
    return terms[0] * v + terms[1] * abs(v)


def boundary_tests():
    try:
        release(100, 219, 60)
    except ValueError:
        pass
    else:
        raise AssertionError("Missing embargo")
    release(100, 220, 60)
    e = pd.DataFrame(
        dict(
            ret=[0.0, 5.0, 4.0],
            funding=[1.0, 2.0, np.nan],
            tie=[True, False, False],
            barrier=[18.0, 18.0, 18.0],
        )
    )
    price = rankpay(e, np.arange(3))
    assert not price[2][-1]
    np.testing.assert_array_equal(
        value(np.array([1, -1, 1]), price), [-31.0, -15.0, 0.0]
    )
    np.testing.assert_array_equal(value(np.array([-1, 0, 0]), price), [-29.0, 0.0, 0.0])
    assert np.allclose(holm([0.04, 0.01, 0.5]), [0.08, 0.03, 0.5])
    print("Embargo, cost, tie, timeout and correction fixtures passed")


# 3 · Three-way logistic, calibration and silence. Row zero is the actual chronology.
def fresh():
    return dict(
        beta=np.zeros((R, 3, 31), np.float32),
        counts=np.zeros((R, 3, 32)),
        n=np.zeros(32),
        prior=deque(maxlen=3),
        risk=deque(maxlen=6),
    )


def logits(beta, x):
    return (beta.reshape(-1, 31) @ x.T).reshape(R, 3, -1).transpose(0, 2, 1)


def prob(z):
    tmp = np.exp(z - z.max(2, keepdims=True))
    return tmp / tmp.sum(2, keepdims=True)


def advance(q, p):
    x, y = p["x"], p["y"]
    beta = q["beta"]
    for j in range(0, len(x), 128):
        a = x[j : j + 128]
        err = prob(logits(beta, a)) - (y[:, j : j + 128, None] == CL)
        beta -= 0.2 * ((err.transpose(0, 2, 1) @ a) / len(a) + 0.001 * beta)
    assert np.isfinite(beta).all()
    design = np.eye(32)[p["code"]]
    q["n"] += design.sum(0)
    for j, v in enumerate(CL):
        q["counts"][:, j] += (y == v) @ design
    p["after"] = beta.copy()
    q["prior"].append(p)


def calibrate(beta, p):
    z = logits(beta, p["x"])
    target = p["y"][:, :, None] == CL
    losses = []
    for scale in TEMP:
        q = prob(z * scale)
        losses.append(-np.log(np.maximum(1e-12, (q * target).sum(2))).mean(1))
    losses = np.array(losses)
    assert np.isfinite(losses).all()
    return TEMP[losses.argmin(0)], losses[:, 0]


def choose(beta, sc, p):
    pr = prob(logits(beta, p["x"]) * sc[:, None, None])
    v = CL[pr.argmax(2)]
    conf = pr.max(2)
    terms = rankpay(p["d"], p["ix"])
    net = value(v, terms)
    score = np.stack([np.where(conf >= c, net, 0).sum(1) for c in CUT])
    assert np.isfinite(score).all()
    j = score.argmax(0)
    assert (score[j, np.arange(R)] >= 0).all()
    return CUT[j], score[:, 0]


def policy(q, p):
    tr, cal, tune = q["prior"]
    h = p["h"]
    for before, after in ((tr, cal), (cal, tune), (tune, p)):
        release(int(before["t"][-1] + h), int(after["t"][0]), h)
        assert before["b"] <= after["a"]
    beta = tr["after"]
    sc, loss = calibrate(beta, cal)
    cut, score = choose(beta, sc, tune)
    z = logits(beta, p["x"])
    pr = prob(z.astype(float) * sc[:, None, None])
    raw = prob(z[:1].astype(float))[0]
    assert np.allclose(pr.sum(2), 1) and np.array_equal(pr.argmax(2), z.argmax(2))
    v = CL[z.argmax(2)]
    select = np.where(pr.max(2) >= cut[:, None], v, 0)
    n = q["n"]
    counts = q["counts"]
    code = p["code"]
    major = CL[counts.sum(2).argmax(1)]
    base = CL[fit(n, counts.reshape(-1, 32)).reshape(R, 3, 32).argmax(1)]
    side = [select, v, major[:, None], 1, X[code, 1], X[code, 3], base[:, code], -1, 0]
    controls = [np.broadcast_to(w, select.shape) for w in side]
    return controls, pr[0], raw, sc, cut, loss, score


def direction(q, p):
    s, h, mo = p["s"], p["h"], p["mo"]
    tr, cal, tune = q["prior"]
    side, pr, raw, sc, cut, loss, score = policy(q, p)
    if (s, h) not in tested:
        # Perturb the whole test label and settlement table. Decisions must be identical.
        future = dict(
            p, y=-p["y"], d=p["d"].assign(funding=1000, ret=-500, y=0, tie=True)
        )
        alt = policy(q, future)
        for aa, bb in zip(side, alt[0]):
            np.testing.assert_array_equal(aa, bb)
        for aa, bb in zip((pr, raw, sc, cut), alt[1:5]):
            np.testing.assert_array_equal(aa, bb)
        tested.add((s, h))
    terms = rankpay(p["d"], p["ix"])
    sums = dnull[s, h]
    sums[:, -1] += terms[-1].sum(1)
    d = p["d"].copy()
    d["month"] = mo
    d["market"] = s
    d["scale"] = sc[0]
    d["threshold"] = cut[0]
    for j, k in enumerate(MODELS):
        d[k] = side[j][0]
        sums[:, j] += value(side[j], terms).sum(1)
    for j, k in enumerate(["flat", "down", "up"]):
        d["p_" + k] = pr[:, j]
        d["raw_" + k] = raw[:, j]
    folds.append(
        dict(
            market=s,
            h=h,
            test=mo,
            fit_through=tr["mo"],
            calibration=cal["mo"],
            selection=tune["mo"],
            fit_end=tr["t"][-1] + h,
            cal_call=cal["t"][0] - 60,
            cal_end=cal["t"][-1] + h,
            selection_call=tune["t"][0] - 60,
            selection_end=tune["t"][-1] + h,
            first_test_call=p["t"][0] - 60,
            fit_n=int(q["n"].sum()) - len(cal["t"]) - len(tune["t"]),
            cal_n=len(cal["t"]),
            selection_n=len(tune["t"]),
            test_n=len(d),
            scale=sc[0],
            threshold=cut[0],
            cal_losses=json.dumps(loss.tolist()),
            selection_totals=json.dumps(score.tolist()),
            silent=bool(cut[0] > 1),
        )
    )
    return d


def forecast_tests():
    # Calibration and threshold choice must not use any later observations.
    assert np.array_equal(CL, [0, -1, 1]) and CUT[0] > 1 and CUT[-1] == 0
    assert (np.diff(CUT) < 0).all() and (TEMP > 0).all()
    z = np.array([[[1.0, 2.0, 3.0], [-2.0, 0.0, 1.0]]])
    np.testing.assert_array_equal(prob(z).argmax(2), prob(z * 0.5).argmax(2))
    assert np.allclose(prob(np.zeros((1, 2, 3))), 1 / 3)
    assert np.allclose(fit(np.ones(32) * 2, np.ones((1, 32))), 0.5)
    print("Probability and selection fixtures passed")


# 4 · Separate risk forecasts. Never feed realized risk back into trade selection.
PARAM = dict(
    objective="regression",
    metric="None",
    max_depth=3,
    num_leaves=7,
    min_data_in_leaf=12,
    learning_rate=0.12,
    max_bin=31,
    verbosity=-1,
    device_type="cpu",
    deterministic=True,
    seed=SEED,
    num_threads=1,
    force_col_wise=True,
    feature_pre_filter=False,
)


def vol_block(p):
    good = p["valid"]
    t = p["t"][good]
    x = p["rvx"][good]
    y = p["rvy"][good]
    if not len(t):
        return None
    perm, ids = orders(t, p["a"])
    return (x, y[perm[ids]], int(t[-1] + p["h"]))


def risk_fit(x, y, test):
    import lightgbm as lgb

    # Both forecasters see the same settled labels. No early stopping or tuning.
    logy = np.log(np.maximum(y, 0.1))
    har = lambda xx: np.column_stack([np.ones(len(xx)), xx[:, :3]])
    pred = har(test) @ np.linalg.lstsq(har(x), logy.T, rcond=None)[0]
    trees = np.zeros((len(y), len(test)))
    dataset = lgb.Dataset(
        x, label=logy[0], params=PARAM, free_raw_data=False
    ).construct()
    for j, row in enumerate(logy):
        dataset.set_label(row)
        tree = lgb.Booster(params=PARAM, train_set=dataset)
        for _ in range(12):
            if tree.update():
                break
        trees[j] = tree.predict(test, num_threads=1)
    return np.maximum(0.1, np.exp(pred.T)), np.maximum(0.1, np.exp(trees))


def risk(q, p, block):
    assert block is not None and q["risk"]
    x = np.concatenate([r[0] for r in q["risk"]])
    y = np.concatenate([r[1] for r in q["risk"]], axis=1)
    test, actual, _ = block
    assert p["valid"].all() and np.isfinite(x).all() and np.isfinite(test).all()
    last = q["risk"][-1][2]
    release(last, p["t"][0], p["h"])
    har, tree = risk_fit(x, y, test)
    assert np.isfinite(har).all() and np.isfinite(tree).all()
    s, h = p["s"], p["h"]
    tot = rnull[s, h]
    tot[:, 0] += abs(har - actual).sum(1)
    tot[:, 1] += abs(tree - actual).sum(1)
    tot[:, 2] += len(test)
    folds[-1].update(risk_train=len(x), risk_last=last, risk_test=len(test))
    return actual[0], har[0], tree[0]


def risk_fixture():
    # Synthetic boundary test for independent refits. Never used as a research observation.
    x = np.arange(400).reshape(40, 10).astype(float)
    y = np.stack([np.ones(40), np.ones(40) * 2])
    a, b = risk_fit(x, y, x[:2])
    np.testing.assert_allclose(b, [[1, 1], [2, 2]], rtol=1e-5)
    np.testing.assert_allclose(a, b, rtol=1e-5)
    print("Independent CPU risk refit fixtures passed")


def generate():
    src = Source(P2)
    aux = Source(P3)

    def previous_checks():
        n = "report/availability.csv"
        buf = aux.z.read(n)
        assert digest(buf) == aux.m[n]
        receipts[n] = aux.m[n]
        r = pd.read_csv(io.BytesIO(buf))
        assert len(r) == 192 and r.future_invariance.eq(True).all()

    previous_checks()
    models = defaultdict(fresh)
    tails = {}
    tic = clock.monotonic()
    for dt in pd.date_range("2019-12-01", "2026-12-01", freq="MS"):
        mo = str(dt)[:7]
        a = max(start(str(dt)), start("2019-12-31"))
        b = min(start(str(dt + pd.offsets.MonthBegin())), STOP)
        for s in MARKETS if dt.year >= 2026 else MARKETS[:2]:
            name = s + "-" + mo + ".parquet"
            m = src.parquet("minutes/" + name)
            assert (
                m.index.is_unique
                and m.index.is_monotonic_increasing
                and a <= m.index.min() <= m.index.max() < b <= STOP
            )
            g = pd.concat([tails[s], m]) if s in tails else m
            g = g.reindex(np.arange(int(g.index.min()), b))
            tails[s] = g.tail(43260).copy()
            if dt.year == 2019:
                continue
            z = src.parquet("targets/" + name)
            f = aux.parquet("features/" + name)
            assert z[["t", "h"]].equals(f[["t", "h"]]) or np.array_equal(
                z[["t", "h"]].values, f[["t", "h"]].values
            )
            assert (z.t >= a).all() and (z.t + z.h <= b).all()
            scored = []
            inputs = []
            for h in H:
                p = partition(s, mo, a, b, h, g, z, f)
                if p is None:
                    continue
                q = models[s, h]
                block = vol_block(p)
                u = p["d"].copy()
                u[["r" + str(j) for j in range(10)]] = p["rvx"]
                u["realized_bp"] = p["rvy"]
                inputs.append(
                    pd.concat(
                        [
                            u,
                            pd.DataFrame(
                                p["x"], columns=["x" + str(j) for j in range(31)]
                            ),
                        ],
                        axis=1,
                    )
                )
                if len(q["prior"]) == 3:
                    d = direction(q, p)
                    d["rv_bp"], d["har_bp"], d["lgb_bp"] = risk(q, p, block)
                    scored.append(d)
                    frames[s, h].append(d)
                advance(q, p)
                if block is not None:
                    q["risk"].append(block)
            if inputs:
                compare("training/" + name, pd.concat(inputs, ignore_index=True))
            if scored:
                compare("predictions/" + name, pd.concat(scored, ignore_index=True))
        if dt.month % 3 == 0 or len(folds) <= 10:
            print(
                "P5 progress",
                mo,
                len(folds),
                "folds",
                round(clock.monotonic() - tic),
                "s",
                flush=True,
            )
    src.z.close()
    aux.z.close()
    assert len(tested) == 12 and len(frames) == 12 and len(audit) > 540
    assert all(r["test_n"] == r["risk_test"] and r["fit_n"] > 0 for r in folds)
    print("All month checks passed", len(audit), "partitions", len(folds), "test folds")


def compare(name, actual):
    payload = archive.read("Phase5-20261231-192139/" + name)
    assert digest(payload) == manifest[name]
    expected = pd.read_parquet(io.BytesIO(payload))
    exact = [
        k
        for k in [
            "t",
            "h",
            "y",
            "tie",
            "timeout",
            "elapsed",
            "threshold",
            "scale",
            *MODELS,
        ]
        if k in expected
    ]
    pd.testing.assert_frame_equal(
        actual[exact], expected[exact], check_exact=True, check_dtype=False
    )
    pd.testing.assert_frame_equal(
        actual, expected, check_dtype=False, rtol=1e-5, atol=1e-6, obj=name
    )
    checked.add(name)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    here = Path(__file__).resolve().parent
    manifest = json.loads((here / "manifest.json").read_bytes())
    checked = set()
    receipts = {}
    frames = defaultdict(list)
    folds = []
    audit = []
    tested = set()
    dnull = defaultdict(lambda: np.zeros((R, len(MODELS) + 1)))
    rnull = defaultdict(lambda: np.zeros((R, 3)))
    with (
        zipfile.ZipFile(ROOT / "drive-download-20261231T213026Z-1-001.zip") as archive,
        threadpool_limits(limits=1),
    ):
        boundary_tests()
        forecast_tests()
        risk_fixture()
        generate()
    assert receipts == json.loads((here / "sources.json").read_bytes())["sha256"]
    assert checked == {
        k for k in manifest if k.startswith(("training/", "predictions/"))
    }
    assert len(folds) == 538 and len(audit) == 574
    print("Verified", len(checked), "observed partitions")
