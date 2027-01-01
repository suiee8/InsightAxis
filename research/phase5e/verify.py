"""Independent observed-row reconstruction, monthly embargo and decision checks."""

import json
import zipfile

import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from replay import HERE, LOCAL, MANIFEST, RISK, ZIP, b, read


def reconstruct(z, s, h, d, folds):
    # Re-create the two pre-test risk forecasts. After this warm-up the
    # original independent Phase 5 risk archive supplies the expected inputs.
    warm = []
    xs = []
    ys = []
    for k in sorted(n for n in MANIFEST["phase5"] if n.startswith("training/" + s)):
        frame = read(z, k)
        w = frame[frame.h == h].copy()
        if not len(w):
            continue
        if xs:
            har, lgb = b.risk_fit(
                np.vstack(xs), np.concatenate(ys)[None, :], w[RISK].values
            )
            w["forecast_bp"] = (har if h == 1440 else lgb)[0]
            w["month"] = k.split("/")[1][8:15]
            warm.append(w)
        if len(warm) == 2:
            break
        valid = w.realized_bp.notna()
        xs.append(w.loc[valid, RISK].values)
        ys.append(w.loc[valid, "realized_bp"].values)
    assert warm[-1].t.max() + 2 * h <= d.call.min()
    risk = d.har_bp if h == 1440 else d.lgb_bp
    np.testing.assert_allclose(risk, d.forecast_bp, rtol=1e-5)
    cols = ["month", "y", "code", "ret", "tie", "funding", "forecast_bp", "barrier"]
    q = pd.concat([k[cols] for k in warm] + [d[cols]], ignore_index=True)
    nup = q.code.map(lambda x: int(x).bit_count())
    q["r"] = 2 * (q.forecast_bp >= 2 * q.barrier).astype(int) + nup.isin([0, 1, 4, 5])
    np.testing.assert_array_equal(q.r.tail(len(d)), d.regime)
    # Subtract the entire current month, even for its final decision.
    q["count_all"] = 1
    q["direction"] = q.y.ne(0).astype(int)
    q["double"] = q.tie.astype(int)
    q["move"] = np.where(q.y.eq(0) & ~q.tie, q.ret / q.barrier, 0)
    q["known"] = q.funding.notna().astype(int)
    keys = ["count_all", "direction", "double", "move", "known", "funding"]
    m = q.groupby(["r", "month"])[keys].sum()
    prev = m.groupby(level=0).cumsum() - m
    u = (
        q[["r", "month"]]
        .join(prev, on=["r", "month"])
        .tail(len(d))
        .reset_index(drop=True)
    )
    f = folds.sort_values("test")
    np.testing.assert_array_equal(
        q.groupby("month").size().cumsum().shift().tail(len(f)), f.book_n
    )
    p_touch = (u.direction + 50 * (1 - d.p_flat)) / (50 + u.count_all)
    p_long = p_touch * d.p_up / (d.p_up + d.p_down)
    p_short = p_touch - p_long
    residual = (1 - p_touch) / (u.count_all - u.direction + 50)
    fee = u.funding / (50 + u.known)
    up = d.barrier * (p_long - p_short + residual * (u.move - u.double)) - 12 - fee
    down = d.barrier * (p_short - p_long - residual * (u.move + u.double)) - 12 + fee
    np.testing.assert_allclose(d.long_bp, up, atol=1e-7)
    np.testing.assert_allclose(d.short_bp, down, atol=1e-7)
    np.testing.assert_array_equal(
        d.selective, np.where(up > 0, 1, np.where(down > 0, -1, 0))
    )
    assert (
        not d.t.duplicated().any()
        and (d.call == d.t - 60).all()
        and (d.t + h <= b.STOP).all()
    )
    assert (
        (f.fit < f.cal).all() and (f.cal < f.prior).all() and (f.prior < f.test).all()
    )
    for end, call in [
        ("fit_end", "cal_call"),
        ("cal_end", "prior_call"),
        ("last_deadline", "first_call"),
    ]:
        assert (f[call] - f[end] >= h).all()
    assert (
        d.groupby("month").call.min().to_dict()
        == f.set_index("test").first_call.to_dict()
    )


def verify():
    prior = json.loads((HERE.parent / "phase5d/manifest.json").read_bytes())
    for k in [
        "phase5d/registry.csv",
        "phase5/replay_source.py",
        "phase5/manifest.json",
    ]:
        assert b.digest((HERE.parent / k).read_bytes()) == prior["research/" + k]
    f = pd.read_csv(HERE / "folds.csv")
    assert len(f) == 538 and f.rows.sum() == 166650
    controls = pd.read_csv(HERE / "comparisons.csv")
    assert len(controls) == 180
    scores = pd.read_csv(HERE / "scores.csv")
    reg = pd.read_csv(HERE / "registry.csv")
    assert list(reg.trial) == list(range(1, 304))
    assert scores.plan_sha256.eq(b.digest((HERE / "PLAN.txt").read_bytes())).all()
    assert scores.runs.min() >= 199
    assert scores.runs.min() == 6399 or scores.holm_floor.min() > 0.05
    assert reg.p.between(0, 1).all()
    order = np.argsort(reg.p.values)
    np.testing.assert_allclose(
        reg.holm_303.values[order],
        np.minimum(
            1, np.maximum.accumulate(reg.p.values[order] * np.arange(303, 0, -1))
        ),
    )
    checks = []
    with zipfile.ZipFile(ZIP) as z:
        for h in b.H:
            frames = []
            for s in b.MARKETS:
                d = pd.read_parquet(LOCAL / f"{s}-{h}.parquet")
                reconstruct(z, s, h, d, f[(f.market == s) & (f.h == h)])
                frames.append(d)
                checks.append(
                    dict(
                        market=s,
                        h=h,
                        decisions=len(d),
                        folds=d.month.nunique(),
                        payoff_match=True,
                        embargo=True,
                    )
                )
            for s, d in zip(
                [*b.MARKETS, "Pooled"], frames + [pd.concat(frames, ignore_index=True)]
            ):
                for c in controls[
                    (controls.market == s) & (controls.h == h)
                ].itertuples():
                    side = d[c.model]
                    pay = (
                        np.where(d.tie, -d.barrier, d.ret * side)
                        - 12
                        - side * d.funding
                    )
                    calls = pay[side != 0].dropna()
                    assert len(calls) == c.priced and (side != 0).sum() == c.calls
                    np.testing.assert_allclose(
                        calls.mean(), c.net_bp, atol=1e-8, equal_nan=True
                    )
                    if c.model == "selective":
                        r = scores[(scores.market == s) & (scores.h == h)].iloc[0]
                        m = pay.where(side != 0, 0).groupby(d.month).sum()
                        assert len(m) == r.months and (m > 0).sum() == r.positive
                        gates = [
                            r.net_bp > 0 and r.lo > 0,
                            r.margin_lo > 0 and r.matched_lo > 0,
                            r.positive >= 0.7 * len(m) and m.sum() > m.max(),
                            r.holm <= 0.05,
                            r.weeks >= r.required_observed,
                        ]
                        assert (
                            gates == [r.g1, r.g2, r.g3, r.g4, r.g5]
                            and all(gates) == r.all_five
                        )
    pd.DataFrame(checks).to_csv(HERE / "checks.csv", index=False)
    print(
        "Verified 166650 decisions, 538 folds, 180 policy/control summaries and 303 registrations."
    )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    with threadpool_limits(limits=1):
        verify()
