import sys
from inputs import M, S, L, STOP, minute
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "phase5"))
import replay_source as b
import numpy as np
import pandas as pd
from scipy.stats import norm
from threadpoolctl import threadpool_limits

b.R = 10000
FAMILY = 423
grid = pd.MultiIndex.from_product(
    [S, b.H, M + ["Pooled"]], names=["rule", "h", "market"]
).to_frame(index=False)
grid = pd.concat(
    [
        grid,
        grid.query("rule=='liquidations' and h==1440").assign(
            rule="liquidations_lag24"
        ),
    ],
    ignore_index=True,
)
grid["trial"] = np.arange(344, FAMILY + 1)
grid["lead"] = 60


def draws():
    first = b.start("2020-01-01") // 1440
    days = b.STOP // 1440 - first
    rng = np.random.default_rng(551907)
    w = np.empty((3000, days))
    for row in w:
        start = rng.integers(days, size=(days + 6) // 7)
        idx = (start[:, None] + np.arange(7)) % days
        row[:] = np.bincount(idx.ravel()[:days], minlength=days)
    return first, w


def interval(x):
    return np.quantile(x, [0.025, 0.975]) if np.isfinite(x).all() else (np.nan, np.nan)


def price(d, k):
    a = d[k].to_numpy()
    assert np.isin(a, [-1, 0, 1]).all()
    trade = (a != 0) & d.funding.notna().to_numpy()
    gross = np.where(d.tie, -d.barrier, a * d.ret)
    return np.where(trade, gross - 12 - a * d.funding, 0.0), trade, gross


def statistics(d, lead, market, h, first, w, controls, months):
    meta = dict(lead=lead, market=market, h=h)
    names = b.MODELS + [
        "Logistic_adaptive",
        "LightGBM_adaptive",
        "original60",
        "frozen5E",
    ]
    known = d.funding.notna().to_numpy()
    days = d.t.to_numpy() // 1440 - first
    values = []
    for k in names:
        net, tr, gross = price(d, k)
        a = d[k].to_numpy()
        take = a != 0
        row = dict(
            **meta,
            model=k,
            n=len(d),
            calls=take.sum(),
            priced=tr.sum(),
            coverage=take.mean(),
            accuracy=(a[take] == d.y.to_numpy()[take]).mean() if take.any() else np.nan,
            net_bp=net[tr].mean() if tr.any() else np.nan,
            net_opportunity_bp=net.sum() / known.sum(),
            gross_bp=gross[tr].mean() if tr.any() else np.nan,
            funding_bp=(a[tr] * d.funding.to_numpy()[tr]).mean()
            if tr.any()
            else np.nan,
        )
        controls.append(row)
        if k == "selective":
            primary = row.copy()
            priced = tr
        values.append(net)
    v = np.column_stack(values)
    net = v[:, 0]
    z = pd.DataFrame(
        dict(month=d.month, net=net, priced=priced, calls=d.selective != 0, known=known)
    )
    m = z.groupby("month").sum()
    months.append(m.reset_index().assign(**meta))
    matrix = np.column_stack([known, priced, v, v[:, 1:] * priced[:, None]])
    daily = np.zeros((w.shape[1], matrix.shape[1]))
    np.add.at(daily, days, matrix)
    r = w @ daily
    pnl = r[:, 2]
    comp = r[:, 3 : 2 + len(names)]
    matched = r[:, 2 + len(names) :]
    with np.errstate(invalid="ignore", divide="ignore"):
        lo, hi = interval(pnl / r[:, 1])
        ml, mh = interval((pnl - comp.max(1)) / r[:, 0])
        el, eh = interval((pnl - matched.max(1)) / r[:, 1])
        dl, dh = interval((pnl - comp[:, -1]) / r[:, 0])
    weeks = len(np.unique((d.t.to_numpy()[priced] // 1440 + 3) // 7))
    sd = net[priced].std(ddof=1) if priced.sum() > 1 else np.nan

    def need(effect):
        if sd > 0 and effect > 0:
            return max(
                2,
                int(
                    np.ceil(
                        ((norm.ppf(1 - 0.025 / FAMILY) + norm.ppf(0.8)) * sd / effect)
                        ** 2
                    )
                ),
            )
        return np.nan

    req = need(primary["net_bp"])
    good = (m.net > 0).sum()
    ex = m.net.sum() - m.net.max()
    return dict(
        **primary,
        lo=lo,
        hi=hi,
        best=names[1 + v[:, 1:].sum(0).argmax()],
        margin_lo=ml,
        margin_hi=mh,
        matched_lo=el,
        matched_hi=eh,
        delta5E_bp=(net.sum() - v[:, -1].sum()) / known.sum(),
        delta5E_lo=dl,
        delta5E_hi=dh,
        positive=good,
        months=len(m),
        ex_best_total_bp=ex,
        weeks=weeks,
        required_observed=req,
        required_1bp=need(1),
        g1=primary["net_bp"] > 0 and lo > 0,
        g2=ml > 0 and el > 0,
        g3=good >= 0.7 * len(m) and ex > 0,
        g5=weeks >= req,
        history="insufficient history" if market.startswith("XA") else "exploratory",
    )


def decide(rule, x, prev):
    if rule == "liquidity":
        return np.where(x > 1, prev, 0)
    threshold = {"flow": 0.2, "venue": 10, "liquidations": 0.5, "imbalance": 0.15}[rule]
    return np.where(
        np.abs(x) >= threshold, np.sign(x) * (-1 if rule == "liquidations" else 1), 0
    )


def panel(s, h, rule, f):
    d = pd.read_parquet(HERE.parent / f"phase5f/local/{s}-{h}.parquet").rename(
        columns={"selective": "frozen5E"}
    )
    start = minute("2023-01-01" if rule in S[3:] else "2020-04-01")
    d = d.loc[d.t >= start].sort_values("t").reset_index(drop=True)
    assert d.market.eq(s).all() and d.h.eq(h).all() and d.t.diff().dropna().ge(h).all()
    assert (
        d.call.eq(d.t - 60).all()
        and (d.t + h <= STOP).all()
        and d.call.mod(60).eq(0).all()
    )
    lag = 1560 if rule == "liquidations_lag24" else 120
    rule = rule.split("_")[0]
    x = f[rule].reindex(d.call - lag).to_numpy()
    d["available"] = np.isfinite(x)
    d["selective"] = decide(rule, x, d.previous.to_numpy())
    assert (d.available | d.selective.eq(0)).all()
    return d


def placebo(d):
    # Every weekly order is priced once per month. Draw IDs are shared across markets.
    dist = np.zeros(b.R)
    for month, z in d.groupby("month"):
        perm, ids = b.orders(z.t.to_numpy(), minute(month + "-01"))
        a = z.selective.to_numpy()
        long = price(z.assign(side=1), "side")[0]
        short = price(z.assign(side=-1), "side")[0]
        payoff = long[perm] @ (a == 1) + short[perm] @ (a == -1)
        dist += payoff[ids]
    np.testing.assert_allclose(dist[0], price(d, "selective")[0].sum(), atol=1e-7)
    return dist


def main():
    assert grid.equals(pd.read_csv("registration.csv"))
    past = pd.read_csv("../phase5f/registry.csv").drop(columns="holm_343")
    assert past.trial.tolist() == list(range(1, 344)) and past.p.between(0, 1).all()
    first, w = draws()
    rows = []
    controls = []
    months = []
    features = {s: pd.read_parquet(L / f"{s}.parquet") for s in M}
    for rule in S + ["liquidations_lag24"]:
        for h in [1440] if rule == "liquidations_lag24" else b.H:
            parts = []
            total = np.zeros(b.R)
            for s in M + ["Pooled"]:
                if s == "Pooled":
                    if not parts:
                        assert rule == "liquidations" and h == 1440
                        continue
                    d = pd.concat(parts, ignore_index=True)
                    dist = total
                else:
                    d = panel(s, h, rule, features[s])
                    if not d.available.any():
                        assert (rule == "flow" and s.startswith("XA")) or (
                            rule == "liquidations" and h == 1440
                        )
                        continue
                    parts.append(d)
                    dist = placebo(d)
                    total += dist
                c = []
                m = []
                row = statistics(d, 60, s, h, first, w, c, m)
                assert np.isclose(
                    dist[0] / d.funding.notna().sum(), row["net_opportunity_bp"]
                )
                hits = (dist[1:] >= dist[0] - 1e-8).sum()
                row.update(
                    rule=rule,
                    available=d.available.sum(),
                    runs=b.R - 1,
                    exceedances=hits,
                    p=(hits + 1) / b.R,
                )
                rows.append(row)
                controls.extend(dict(**x, rule=rule) for x in c)
                months.append(m[0].assign(rule=rule))
    scores = grid.merge(
        pd.DataFrame(rows), on=["market", "h", "rule", "lead"], validate="1:1"
    )
    assert len(scores) == 69
    ledger = grid.merge(scores[["trial", "p"]], on="trial", how="left").assign(
        phase="5G", scenario="benchmark"
    )
    ledger["status"] = np.where(ledger.p.isna(), "unavailable", "tested")
    ledger["p"] = ledger.p.fillna(1.0)
    ledger = pd.concat([past, ledger], ignore_index=True)
    ledger["holm_423"] = b.holm(ledger.p.to_numpy())
    scores["holm"] = scores.trial.map(ledger.set_index("trial").holm_423)
    scores["g4"] = scores.holm <= 0.05
    scores["all_five"] = scores[["g1", "g2", "g3", "g4", "g5"]].all(axis=1)
    scores["eligible_candidate"] = (
        scores.all_five
        & scores.history.eq("exploratory")
        & ~scores.rule.str.startswith("liquidations")
    )
    ledger.to_csv("registry.csv", index=False)
    scores.to_csv("scores.csv", index=False)
    pd.DataFrame(controls).to_csv("comparisons.csv", index=False)
    pd.concat(months).to_csv("monthly.csv", index=False)
    print(scores[["g1", "g2", "g3", "g4", "g5", "all_five"]].sum())
    print(
        scores.query("market=='Pooled'")[
            [
                "rule",
                "h",
                "calls",
                "net_bp",
                "lo",
                "hi",
                "positive",
                "months",
                "p",
                "holm",
            ]
        ]
        .round(3)
        .to_string(index=False)
    )


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
