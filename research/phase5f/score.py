"""Paired calendar bootstrap and registered five-gate decision."""

import argparse
import json

import numpy as np
import pandas as pd
from scipy.stats import norm
from threadpoolctl import threadpool_limits

from diagnostics import diagnostics, panel
from refit import HERE, LOCAL, b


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


def price(d, k, cost):
    a = d[k].to_numpy()
    assert np.isin(a, [-1, 0, 1]).all()
    trade = (a != 0) & d.funding.notna().to_numpy()
    gross = np.where(d.tie, -d.barrier, a * d.ret)
    return np.where(trade, gross - cost - a * d.funding, 0.0), trade, gross


def statistics(d, lead, market, h, first, w, controls, months, scenario, cost):
    rule = "hourly_bins" if "frozen5E" in d else "matched_5E"
    meta = dict(
        rule=rule, scenario=scenario, cost_bp=cost, lead=lead, market=market, h=h
    )
    names = (
        b.MODELS
        + (["frozen5E"] if rule == "hourly_bins" else [])
        + ["Logistic_adaptive", "LightGBM_adaptive", "original60"]
    )
    known = d.funding.notna().to_numpy()
    days = d.t.to_numpy() // 1440 - first
    values = []
    for k in names:
        net, tr, gross = price(d, k, cost)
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
                        ((norm.ppf(1 - 0.025 / 333) + norm.ppf(0.8)) * sd / effect) ** 2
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


def nulls(extra):
    t = pd.concat(
        [
            pd.read_csv(p)
            for p in HERE.glob(("extra-" if extra else "") + "null-*-60.csv")
        ],
        ignore_index=True,
    )
    keys = ["market", "h", "run"]
    assert not t[t.run > 0].duplicated(keys).any()
    t = t.drop_duplicates(keys)
    past = (
        pd.read_csv(HERE.parent / "phase5e/null-0-60.csv").set_index(keys).sort_index()
    )
    if not extra:
        np.testing.assert_allclose(
            t[t.run <= 199].set_index(keys).sort_index()[["net", "known"]],
            past[["net", "known"]],
            atol=1e-7,
        )
    pooled = (
        t.groupby(["h", "run"], as_index=False)[["net", "known", "priced"]]
        .sum()
        .assign(market="Pooled")
    )
    return pd.concat([t, pooled]).sort_values(keys)


def gates(rows):
    samples = {"matched_5E": nulls(False), "hourly_bins": nulls(True)}
    old = pd.read_csv(HERE.parent / "phase5e/registry.csv")
    assert len(old) == 303 and old.p.between(0, 1).all()
    plan = pd.read_csv(HERE / "registration.csv")
    assert plan.plan_sha256.eq(b.digest((HERE / "PLAN.txt").read_bytes())).all()
    extra = pd.read_csv(HERE / "registration-extra.csv")
    assert extra.plan_sha256.eq(
        b.digest((HERE / "recalibration-plan.txt").read_bytes())
    ).all()
    plan = pd.concat(
        [plan.assign(rule="matched_5E"), extra.assign(rule="hourly_bins")],
        ignore_index=True,
    )
    for r in rows:
        raw = samples[r["rule"]]
        n = int(raw.run.max())
        assert 199 <= n <= 6999
        q = raw[(raw.market == r["market"]) & (raw.h == r["h"])]
        np.testing.assert_array_equal(q.run, np.arange(n + 1))
        v = ((q.net + (12 - r["cost_bp"]) * q.priced) / q.known).values
        np.testing.assert_allclose(v[0], r["net_opportunity_bp"], atol=1e-8)
        hits = int((v[1:] >= v[0] - 1e-10).sum())
        r.update(runs=n, exceedances=hits, p_floor=(hits + 1) / 7000)
    results = pd.DataFrame(rows)
    tests = plan.merge(
        results, on=["market", "h", "scenario", "rule"], how="left", validate="1:1"
    )
    # Missing personal costs reserve the trial, with p=1 and no gate verdict.
    tests["holm_floor"] = b.holm(np.r_[old.p, tests.p_floor.fillna(1)])[303:]
    if (tests.loc[tests.runs < 6999, "holm_floor"] <= 0.05).any():
        raise RuntimeError(f"Continue refits from {n}")
    tests["p"] = tests.p_floor.fillna(1) if n == 6999 else 1.0
    tests["holm"] = b.holm(np.r_[old.p, tests.p])[303:]
    tests["g4"] = tests.holm <= 0.05
    tests["all_five"] = tests[["g1", "g2", "g3", "g4", "g5"]].eq(True).all(axis=1)
    tests["eligible_candidate"] = (
        tests.all_five & tests.history.eq("exploratory") & tests.scenario.eq("primary")
    )
    tests["status"] = np.where(tests.cost_bp.isna(), "pending cost", "scored")
    ledger = pd.concat(
        [
            old.drop(columns="holm_303").assign(status="prior", scenario="prior"),
            tests[["trial", "market", "h", "p", "scenario", "status", "rule"]].assign(
                phase="5F", lead=60
            ),
        ],
        ignore_index=True,
    )
    ledger["holm_343"] = b.holm(ledger.p.to_numpy())
    ledger.to_csv(HERE / "registry.csv", index=False)
    for flag in ["g4", "all_five", "eligible_candidate"]:
        tests[flag] = tests[flag].astype("boolean")
    tests.loc[
        tests.cost_bp.isna(),
        ["g4", "all_five", "eligible_candidate", "holm_floor", "holm", "p"],
    ] = np.nan
    tests.to_csv(HERE / "scores.csv", index=False)
    bounds = results[results.scenario == "zero_bound"].copy()
    # Every nonnegative charge can only reduce monthly sums and trade returns.
    bounds["ruled_out_by_months"] = ~bounds.g3
    bounds["ruled_out_by_net"] = ~bounds.g1
    bounds["max_affordable_bp"] = bounds.net_bp
    bounds.to_csv(HERE / "zero_bound.csv", index=False)
    print(
        bounds[["market", "h", "net_bp", "lo", "positive", "months", "g1", "g3", "g5"]]
        .round(3)
        .to_string(index=False)
    )
    print(tests.groupby("status").size())


def evaluate(costs):
    receipts = json.loads((HERE.parent / "phase5e/manifest.json").read_text())
    for name in [
        "phase5e/registry.csv",
        "phase5e/null-0-60.csv",
        "phase5e/scores.csv",
        "phase5/replay_source.py",
    ]:
        assert b.digest((HERE.parent / name).read_bytes()) == receipts[name]
    first, w = draws()
    controls = []
    months = []
    rows = []
    for h in b.H:
        pieces = [panel(s, h) for s in b.MARKETS]
        for s, d in zip(
            [*b.MARKETS, "Pooled"], pieces + [pd.concat(pieces, ignore_index=True)]
        ):
            for label, (_, _, cost) in costs.items():
                rows.append(
                    statistics(d, 60, s, h, first, w, controls, months, label, cost)
                )
    pieces = [pd.read_parquet(LOCAL / "extra" / f"{s}-60.parquet") for s in b.MARKETS]
    for s, d in zip(
        [*b.MARKETS, "Pooled"], pieces + [pd.concat(pieces, ignore_index=True)]
    ):
        for label, (_, _, cost) in costs.items():
            rows.append(
                statistics(d, 60, s, 60, first, w, controls, months, label, cost)
            )
    gates(rows)
    pd.DataFrame(controls).to_csv(HERE / "comparisons.csv", index=False)
    pd.concat(months).to_csv(HERE / "monthly.csv", index=False)
    diagnostics(costs)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    parser = argparse.ArgumentParser(
        description="All cost arguments are round trip basis points, before funding."
    )
    parser.add_argument("--fee", type=float)
    parser.add_argument("--slippage", type=float)
    parser.add_argument("--total", type=float)
    a = parser.parse_args()
    costs = {"primary": (10.0, 2.0, 12.0), "zero_bound": (0.0, 0.0, 0.0)}
    if a.fee is not None or a.slippage is not None:
        if a.total is not None or a.fee is None or a.slippage is None:
            parser.error("Provide fee and slippage, or total only.")
        costs["personal"] = (a.fee, a.slippage, a.fee + a.slippage)
    elif a.total is not None:
        costs["personal"] = (np.nan, np.nan, a.total)
    if any(not np.isfinite(v) or v < 0 for v in vars(a).values() if v is not None):
        parser.error("Costs must be finite and nonnegative.")
    with threadpool_limits(limits=1):
        evaluate(costs)
