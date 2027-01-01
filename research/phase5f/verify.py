"""Independent check of the decision path and the matched cost identity."""

import numpy as np
import pandas as pd

from diagnostics import panel
from refit import HERE, LOCAL, b


def verify_hourly(s, d):
    x = pd.read_parquet(LOCAL / "extra" / f"{s}-60.parquet")
    np.testing.assert_array_equal(x.frozen5E, d.selective)
    for k in ["t", "ret", "long_bp", "short_bp", "funding", "y", "tie", "barrier"]:
        np.testing.assert_allclose(x[k], d[k], equal_nan=True)
    for side, v in [("long", 1), ("short", -1)]:
        moves = np.where(d.tie, -d.barrier, v * d.ret) - v * d.funding
        band = pd.cut(
            d[side + "_bp"],
            [-np.inf, -25, -12, 0, 5, 15, np.inf],
            right=False,
            labels=False,
        )
        monthly = moves.groupby([band, d.month]).agg(["sum", "count"])
        prev = monthly.groupby(level=0).cumsum() - monthly
        p = prev.reindex(pd.MultiIndex.from_arrays([band, d.month]))
        valid = (p["count"].values >= 50) & (pd.factorize(d.month, sort=True)[0] >= 3)
        value = np.where(
            valid, p["sum"].values / (p["count"].values + 50) - 12, -np.inf
        )
        np.testing.assert_allclose(value, x["cal_" + side], atol=1e-8)
    np.testing.assert_array_equal(
        np.where(
            (x.cal_long > x.cal_short) & (x.cal_long > 0),
            1,
            np.where((x.cal_short > x.cal_long) & (x.cal_short > 0), -1, 0),
        ),
        x.selective,
    )
    return x


def verify():
    scores = pd.read_csv(HERE / "scores.csv")
    m = pd.read_csv(HERE / "monthly.csv")
    reg = pd.read_csv(HERE / "registry.csv")
    assert reg.trial.to_list() == list(range(1, 344))
    assert scores.trial.to_list() == list(range(304, 344))
    assert scores.loc[scores.status == "pending cost", "net_bp"].isna().all()
    assert scores.loc[scores.status == "pending cost", "all_five"].isna().all()
    assert (scores.loc[scores.runs < 6999, "holm_floor"] > 0.05).all()
    ranked = reg.sort_values("p")
    np.testing.assert_allclose(
        ranked.holm_343,
        np.minimum(1, np.maximum.accumulate(ranked.p.values * np.arange(343, 0, -1))),
    )
    f = pd.read_csv(HERE / "folds.csv")
    assert len(f) == 538 and f.rows.sum() == 166650
    for k, l in [
        ("fit_end", "cal_call"),
        ("cal_end", "prior_call"),
        ("last_deadline", "first_call"),
    ]:
        assert ((f[l] - f[k]) >= f.h).all()
    old = pd.read_csv(HERE.parent / "phase5e/scores.csv").sort_values(["market", "h"])
    base = scores[
        (scores.scenario == "primary") & (scores.rule == "matched_5E")
    ].sort_values(["market", "h"])
    for k in [
        "calls",
        "priced",
        "net_bp",
        "accuracy",
        "coverage",
        "lo",
        "hi",
        "exceedances",
        "positive",
        "months",
        "weeks",
        "margin_lo",
        "matched_lo",
    ]:
        np.testing.assert_allclose(base[k], old[k], equal_nan=True, atol=1e-8)
    checks = []
    for h in b.H:
        parts = [panel(s, h) for s in b.MARKETS]
        groups = {"matched_5E": parts}
        if h == 60:
            groups["hourly_bins"] = [
                verify_hourly(s, d) for s, d in zip(b.MARKETS, parts)
            ]
        for rule, frames in groups.items():
            for s, d in zip(
                [*b.MARKETS, "Pooled"], frames + [pd.concat(frames, ignore_index=True)]
            ):
                take = d.selective != 0
                gross = np.where(d.tie, -d.barrier, d.ret * d.selective)
                v = (gross - d.funding * d.selective).where(take)
                free = v.fillna(0).groupby(d.month).sum()
                n = v.groupby(d.month).count()
                assert (free > 0).sum() < 0.7 * len(free), (rule, s, h)
                sample = m[(m.market == s) & (m.rule == rule) & (m.h == h)]
                for label, q in sample.groupby("scenario"):
                    cost = q.cost_bp.iloc[0]
                    q = q.sort_values("month")
                    np.testing.assert_allclose(q.net, free - n * cost, atol=1e-7)
                    np.testing.assert_array_equal(q.priced, n)
                    if label == "zero_bound":
                        continue
                    r = scores[
                        (scores.market == s)
                        & (scores.rule == rule)
                        & (scores.h == h)
                        & (scores.scenario == label)
                    ].iloc[0]
                    np.testing.assert_allclose(
                        r.net_bp, v.mean() - cost, equal_nan=True, atol=1e-7
                    )
                    assert r.positive == (q.net > 0).sum()
                    gates = [
                        r.net_bp > 0 and r.lo > 0,
                        r.margin_lo > 0 and r.matched_lo > 0,
                        r.positive >= 0.7 * len(q) and q.net.sum() > q.net.max(),
                        r.holm <= 0.05,
                        r.weeks >= r.required_observed,
                    ]
                    assert gates == [
                        r.g1,
                        r.g2,
                        r.g3,
                        r.g4,
                        r.g5,
                    ] and r.all_five == all(gates)
                checks.append(
                    dict(
                        rule=rule,
                        market=s,
                        h=h,
                        priced=v.count(),
                        net_intercept_bp=v.mean(),
                        max_positive=(free > 0).sum(),
                        required=int(np.ceil(0.7 * len(free))),
                        months=len(free),
                        gate3_for_any_nonnegative_cost=False,
                    )
                )
    pd.DataFrame(checks).to_csv(HERE / "cost_limits.csv", index=False)
    print(
        "Verified matched monthly repricing, forecast timing, hourly calibration and all gate verdicts."
    )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    verify()
