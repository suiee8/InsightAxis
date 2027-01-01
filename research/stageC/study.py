from signals import *
from itertools import permutations
from pathlib import Path
from scipy.stats import norm
from threadpoolctl import threadpool_limits
import json, hashlib

START = 26428320
STOP = 29977920
R = 20000
BASE = [
    "original60",
    "ungated",
    "majority",
    "up",
    "previous",
    "momentum4",
    "logit",
    "down",
    "cash",
]


def market(d, s, w):
    d = d.reset_index(drop=True)
    assert d.end.max() <= STOP
    hold = HOLDS[w]
    sig = signals(d, w)
    for i, k in enumerate(NAMES):
        d[k] = sig[:, i, 0].astype(int)
        d[k + "_trigger"] = sig[:, i, 1]
        d[k + "_reference"] = sig[:, i, 2]
    relative = d.atr / d.c
    normal = relative.groupby(d.segment).transform(
        lambda x: x.shift().rolling(30).median()
    )
    ratio = relative / normal
    d["vol"] = np.select(
        [ratio.isna(), ratio < 0.75, ratio > 1.25],
        ["warmup", "low", "high"],
        default="normal",
    )
    d = (
        d[(d.end >= START) & (d.end + 60 + hold <= STOP) & (d.atr > 0)]
        .copy()
        .reset_index(drop=True)
    )
    dt = pd.to_datetime(d.end, unit="m")
    d["year"] = dt.dt.year
    d["month"] = dt.dt.strftime("%Y-%m")
    d["up"] = 1
    d["down"] = -1
    d["cash"] = 0
    d[BASE] = d[BASE].fillna(0).astype(int)
    u = d.up_at.values
    l = d.down_at.values
    elapsed = np.minimum(np.minimum(u, l) + 1, hold).astype(int)
    timeout = (u == hold) & (l == hold)
    tie = (u == l) & ~timeout
    dist = d.atr.values / d.entry.values * 10000
    raw = np.where(
        timeout, (d.terminal.values / d.entry.values - 1) * 10000, np.sign(l - u) * dist
    )
    bad = (d.gap_at.values < elapsed) | ~np.isfinite(raw) | ~(d.entry.values > 0)
    elapsed[bad] = hold
    f = np.load(s + ".npz")
    left = np.searchsorted(f["index"], d.offset.values)
    right = np.searchsorted(f["index"], d.offset.values + elapsed)
    fund = np.array([f["rate"][i:j].sum() * 10000 for i, j in zip(left, right)])
    d["fund"] = fund
    d["tie"] = tie
    d["timeout"] = timeout
    d["exit_min"] = d.end + 60 + elapsed
    d["lock"] = np.ceil((60 + elapsed) / w).astype(int)
    d["valid"] = ~bad & np.isfinite(fund)
    for direction, k in [(1, "plus"), (-1, "minus")]:
        d[k] = np.where(
            d.valid, np.where(tie, -dist, direction * raw) - 12 - direction * fund, 0.0
        )
    return d


def policy(d, k, matched=False):
    side = d[k].to_numpy()
    ix = np.flatnonzero(side)
    if not matched:
        ready = -1
        take = []
        starts = d.end.to_numpy()
        stops = d.exit_min.to_numpy()
        for i in ix:
            if starts[i] >= ready:
                take.append(i)
                ready = stops[i]
        ix = np.array(take, dtype=int)
    accepted = np.zeros(len(d), bool)
    accepted[ix] = True
    net = np.where(accepted, np.where(side == 1, d.plus, d.minus), 0.0)
    return net, accepted, accepted & d.valid.values


def random_comparator(d):
    # Exact expectation for a uniform draw from all OTHER eligible times.
    key = [d.year, d.vol]

    def other(col):
        z = d[col].where(d.valid)
        g = z.groupby(key)
        return (g.transform("sum") - z) / (g.transform("count") - 1).replace(0, np.nan)

    return other("plus").values, other("minus").values


def orders(d, w):
    starts = d.end.values // w
    order = list(permutations(range(5)))
    for mo, ix in d.groupby("month", sort=True).indices.items():
        first = pd.Timestamp(mo + "-01").value // 60000000000
        weeks = (d.end.values[ix] - first) // 10080
        chunks = [ix[weeks == j] for j in range(5)]
        perm = np.stack([np.concatenate([chunks[j] for j in p]) for p in order])
        ids = np.r_[
            0, np.random.default_rng([531906, int(first)]).integers(120, size=R)
        ]
        yield ix, perm, ids


def shuffled(d, w):
    # Resample outcomes as a unit and enforce the pending/open lock in each shuffle.
    lock = d.lock.values
    times = d.end.values // w
    pay = np.stack([d.minus.values, d.plus.values])
    acts = d[NAMES].values.astype(int)
    sums = np.zeros((6, R + 1))
    next_at = np.zeros_like(sums, dtype=np.int64)
    for ix, perm, ids in orders(d, w):
        for j, k in np.argwhere(acts[ix] != 0):
            i = ix[j]
            idx = perm[:, j][ids]
            ok = times[i] >= next_at[k]
            sums[k] += ok * pay[int(acts[i, k] > 0), idx]
            next_at[k] = np.where(ok, times[i] + lock[idx], next_at[k])
    return sums


def process(d):
    pos, neg = random_comparator(d)
    overall = np.stack([policy(d, k)[0] for k in BASE], axis=1)
    paired = np.stack([policy(d, k, True)[0] for k in BASE], axis=1)
    res = {}
    for k in NAMES:
        net, accepted, priced = policy(d, k)
        rnd = np.where(priced, np.where(d[k].values == 1, pos, neg), 0.0)
        res[k] = (
            np.column_stack(
                [net, priced, d.valid, overall, paired * priced[:, None], rnd]
            ),
            accepted,
            priced,
        )
    return res


def draws():
    assert pd.Timestamp("2020-04-01").value // 60000000000 == START
    rng = np.random.default_rng(531907)
    days = (STOP - START) // 1440
    result = np.empty((3000, days))
    for r in result:
        a = rng.integers(days, size=(days + 6) // 7)
        r[:] = np.bincount(
            ((a[:, None] + np.arange(7)) % days).ravel()[:days], minlength=days
        )
    return result


def stats(d, x, accepted, priced, boot, null, trial):
    net = x[:, 0]
    y = net[priced]
    n = len(y)
    valid = x[:, 2].sum()
    days = (d.end.values - START) // 1440
    daily = np.zeros((boot.shape[1], x.shape[1]))
    np.add.at(daily, days, x)
    b = boot @ daily

    def ci(arr):
        return (
            np.quantile(arr, [0.025, 0.975])
            if np.isfinite(arr).all()
            else (np.nan, np.nan)
        )

    with np.errstate(divide="ignore", invalid="ignore"):
        lo, hi = ci(b[:, 0] / b[:, 1])
        al, ah = ci((b[:, 0] - b[:, 3:12].max(1)) / b[:, 2])
        ml, mh = ci((b[:, 0] - b[:, 12:21].max(1)) / b[:, 1])
        rl, rh = ci((b[:, 0] - b[:, -1]) / b[:, 1])
    mean = y.mean() if n else np.nan
    weeks = len(np.unique((d.end.values[priced] // 1440 + 3) // 7))

    def need(effect):
        if n > 1 and effect > 0 and y.std(ddof=1) > 0:
            return max(
                2,
                int(
                    np.ceil(
                        (
                            (norm.isf(0.025 / 855) + norm.ppf(0.8))
                            * y.std(ddof=1)
                            / effect
                        )
                        ** 2
                    )
                ),
            )
        return np.nan

    required = need(mean)
    months = pd.period_range("2020-04", "2026-12", freq="M").astype(str)
    z = pd.DataFrame(
        dict(
            net=net,
            events=accepted.astype(int),
            priced=priced.astype(int),
            month=d.month.values,
        )
    )
    m = z.groupby("month").sum().reindex(months, fill_value=0)
    good = int((m.net > 0).sum())
    ex = m.net.sum() - m.net.max()
    np.testing.assert_allclose(null[0], net.sum(), atol=1e-6)
    hits = int((null[1:] >= null[0] - 1e-8).sum())
    sums = x.sum(0)
    comps = pd.DataFrame(
        dict(
            trial=trial,
            model=BASE,
            per_opportunity=sums[3:12] / valid,
            paired_bp=sums[12:21] / max(1, n) if n else np.nan,
        )
    )
    row = dict(
        trial=trial,
        events=int(accepted.sum()),
        priced=n,
        win=(y > 0).mean() if n else np.nan,
        net_bp=mean,
        lo=lo,
        hi=hi,
        best_all=BASE[sums[3:12].argmax()],
        best_paired=BASE[sums[12:21].argmax()],
        overall_lo=al,
        overall_hi=ah,
        matched_lo=ml,
        matched_hi=mh,
        random_bp=sums[-1] / n if n else np.nan,
        random_lo=rl,
        random_hi=rh,
        positive=good,
        months=len(m),
        ex_best=ex,
        weeks=weeks,
        required=required,
        required_1bp=need(1),
        hits=hits,
        p=(hits + 1) / (R + 1),
        g1=mean > 0 and lo > 0,
        g2=al > 0 and ml > 0 and rl > 0,
        g3=good >= 0.7 * len(m) and ex > 0,
        g5=weeks >= required,
    )
    return row, m.reset_index().assign(trial=trial), comps


def breakdown(d, net, accepted, priced, trial, market, rule):
    a = pd.DataFrame(
        dict(
            events=accepted.astype(int),
            priced=priced.astype(int),
            raw=d[rule].ne(0).astype(int),
            wins=(net > 0).astype(int),
            net=net,
            year=d.year,
            vol=d.vol,
        )
    )
    items = []
    for col in ["all", "year", "vol"]:
        z = (
            a.assign(all="all")
            .groupby(col)[["events", "priced", "raw", "wins", "net"]]
            .sum()
            .reset_index()
            .rename(columns={col: "bucket"})
        )
        z["win"] = z.wins / z.priced
        z["net_bp"] = z.net / z.priced
        items.append(z.assign(trial=trial, market=market, group=col))
    return pd.concat(items)


def run():
    reg = pd.read_csv("registered.csv")
    assert (
        len(reg) == 855
        and reg.trial.tolist() == list(range(1, 856))
        and reg.tail(12).status.eq("registered").all()
    )
    assert reg.tail(12).shuffles.eq(R).all() and R == 20000
    data = pd.read_parquet("input.parquet")
    boot = draws()
    parts = {}
    signals_log = []
    periods = []
    months = []
    controls = []
    scores = []
    # Complete all parity and input checks before evaluating any result.
    for w in HOLDS:
        for s in MARKETS:
            d = market(data[(data.width == w) & (data.market == s)], s, w)
            assert len(d) and np.isfinite(d[["plus", "minus", "lock"]]).all().all()
            parts[w, s] = d
    print("Stage C preflight passed", flush=True)
    for w in HOLDS:
        results = {s: process(parts[w, s]) for s in MARKETS}
        null = sum(shuffled(parts[w, s], w) for s in POOL)
        for j, k in enumerate(NAMES):
            trial = reg[
                (reg.phase == "StageC") & (reg.h == HOLDS[w]) & (reg.rule == k)
            ].trial.item()
            for s in MARKETS:
                d = parts[w, s]
                x, accepted, priced = results[s][k]
                periods.append(breakdown(d, x[:, 0], accepted, priced, trial, s, k))
                log = d[
                    [
                        "market",
                        "width",
                        "end",
                        "atr",
                        "entry",
                        "exit_min",
                        "terminal",
                        "up_at",
                        "down_at",
                        "timeout",
                        "tie",
                        "fund",
                        "vol",
                    ]
                ].copy()
                log["trial"] = trial
                log["side"] = d[k]
                log["trigger"] = d[k + "_trigger"]
                log["reference"] = d[k + "_reference"]
                log["accepted"] = accepted
                log["priced"] = priced
                log["net"] = np.where(priced, x[:, 0], np.nan)
                signals_log.append(log[log.side != 0])
            pooled = pd.concat([parts[w, s] for s in POOL], ignore_index=True)
            x, acc, pr = [
                np.concatenate(v) for v in zip(*(results[s][k] for s in POOL))
            ]
            row, m, c = stats(pooled, x, acc, pr, boot, null[j], trial)
            periods.append(breakdown(pooled, x[:, 0], acc, pr, trial, "BTC+ETH", k))
            months.append(m)
            controls.append(c)
            scores.append(row)
            reg.loc[reg.trial == trial, ["p", "status"]] = [row["p"], "tested"]
    reg["holm"] = adjust(reg.p.values)
    summary = reg.tail(12)[["trial", "rule", "h", "scenario", "holm"]].merge(
        pd.DataFrame(scores), on="trial", validate="1:1"
    )
    summary["g4"] = summary.holm <= 0.05
    summary["passed"] = summary[["g1", "g2", "g3", "g4", "g5"]].all(axis=1)
    for name, frame in [
        ("registry", reg),
        ("scores", summary),
        ("periods", pd.concat(periods)),
        ("events", pd.concat(signals_log)),
        ("monthly", pd.concat(months)),
        ("baselines", pd.concat(controls)),
    ]:
        frame.to_csv(name + ".csv", index=False)
    print(
        summary[
            ["trial", "rule", "h", "priced", "net_bp", "lo", "hi", "passed"]
        ].to_string(index=False)
    )
