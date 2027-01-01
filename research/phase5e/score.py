"""Paired calendar bootstrap and registered five-gate decision."""

import numpy as np
import pandas as pd
from scipy.stats import norm
from threadpoolctl import threadpool_limits

from replay import HERE, LOCAL, b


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
    names = b.MODELS + ["Logistic_adaptive", "LightGBM_adaptive", "original60"]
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
                        ((norm.ppf(1 - 0.025 / 303) + norm.ppf(0.8)) * sd / effect) ** 2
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
        delta60_bp=(net.sum() - v[:, -1].sum()) / known.sum(),
        delta60_lo=dl,
        delta60_hi=dh,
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


def placebo(scores):
    raw = pd.concat([pd.read_csv(p) for p in sorted(HERE.glob("null-*-*.csv"))])
    cols = ["lead", "market", "h", "run"]
    assert not raw[raw.run > 0].duplicated(cols).any()
    raw = raw.drop_duplicates(cols)
    pooled = (
        raw.groupby(["lead", "h", "run"], as_index=False)[["net", "known"]]
        .sum()
        .assign(market="Pooled")
    )
    raw = pd.concat([raw, pooled])
    raw["bp"] = raw.net / raw.known
    pivot = raw.pivot(index=cols[:-1], columns="run", values="bp").loc[
        pd.MultiIndex.from_frame(scores[cols[:-1]])
    ]
    assert not pivot.isna().any().any()
    np.testing.assert_allclose(pivot[0], scores.net_opportunity_bp, atol=1e-8)
    runs = len(pivot.columns) - 1
    assert 199 <= runs <= 6399 and list(pivot.columns) == list(range(runs + 1))
    hits = (pivot.values[:, 1:] >= pivot.values[:, [0]] - 1e-10).sum(1)
    past = pd.read_csv(HERE.parent / "phase5d/registry.csv")
    assert len(past) == 288 and past.p.between(0, 1).all()
    scores["runs"] = runs
    scores["exceedances"] = hits
    scores["p_floor"] = (hits + 1) / 6400
    scores["holm_floor"] = b.holm(np.r_[past.p, scores.p_floor])[288:]
    if runs < 6399 and scores.holm_floor.min() <= 0.05:
        raise RuntimeError(f"Additional shuffles required after {runs}")
    scores["p"] = scores.p_floor if runs == 6399 else 1.0
    scores["holm"] = b.holm(np.r_[past.p, scores.p])[288:]
    scores["g4"] = scores.holm <= 0.05
    scores["all_five"] = scores[["g1", "g2", "g3", "g4", "g5"]].all(axis=1)
    scores["eligible_candidate"] = scores.all_five & scores.history.eq("exploratory")
    ledger = pd.concat(
        [
            past[["trial", "phase", "market", "h", "lead", "rule", "p"]],
            scores[["trial", "market", "h", "lead", "p"]].assign(
                phase="5E", rule="regime_payoff"
            ),
        ],
        ignore_index=True,
    )
    ledger["holm_303"] = b.holm(ledger.p.to_numpy())
    ledger.to_csv(HERE / "registry.csv", index=False)


def evaluate():
    first, w = draws()
    controls = []
    months = []
    rows = []
    regions = []
    folds = pd.read_csv(HERE / "folds.csv")
    assert len(folds) == 538 and folds.rows.sum() == 166650
    for h in b.H:
        parts = []
        for s in b.MARKETS:
            d = pd.read_parquet(LOCAL / f"{s}-{h}.parquet")
            assert (
                (d.market == s).all()
                and (d.h == h).all()
                and not d.t.duplicated().any()
            )
            assert (d.call == d.t - 60).all() and (d.t + h <= b.STOP).all()
            parts.append(d)
        for d in parts + [pd.concat(parts, ignore_index=True)]:
            s = d.market.iloc[0] if d.market.nunique() == 1 else "Pooled"
            rows.append(statistics(d, 60, s, h, first, w, controls, months))
            net, tr, gross = price(d, "selective")
            d = d.assign(
                net=net,
                priced=tr,
                trade=d.selective != 0,
                expected=np.maximum(d.long_bp, d.short_bp),
            )
            for r, x in d.groupby("regime"):
                v = x[x.priced]
                regions.append(
                    dict(
                        market=s,
                        h=h,
                        high_vol=bool(r >= 2),
                        agreement=bool(r % 2),
                        n=len(x),
                        calls=x.trade.sum(),
                        priced=len(v),
                        expected_bp=v.expected.mean(),
                        net_bp=v.net.mean(),
                        predicted_touch=x.touch.mean(),
                        observed_touch=(x.y != 0).mean(),
                    )
                )
    scores = pd.read_csv(HERE / "registration.csv").merge(
        pd.DataFrame(rows), on=["lead", "market", "h"], validate="1:1"
    )
    assert len(scores) == 15
    placebo(scores)
    scores.to_csv(HERE / "scores.csv", index=False)
    pd.DataFrame(controls).to_csv(HERE / "comparisons.csv", index=False)
    pd.concat(months).to_csv(HERE / "monthly.csv", index=False)
    pd.DataFrame(regions).to_csv(HERE / "regimes.csv", index=False)
    print(scores[["g1", "g2", "g3", "g4", "g5", "all_five"]].sum())
    print(
        scores[
            [
                "market",
                "h",
                "calls",
                "coverage",
                "accuracy",
                "gross_bp",
                "net_bp",
                "lo",
                "hi",
                "positive",
                "months",
                "holm_floor",
            ]
        ]
        .round(4)
        .to_string(index=False)
    )


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        evaluate()
