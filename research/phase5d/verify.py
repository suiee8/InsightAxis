"""Independent checks on decisions, gate calculations and archived predictions."""

import json
import numpy as np
import pandas as pd
from prepare import HERE, CACHE, LEADS, base as b


def verify():
    scores = pd.read_csv(HERE / "scores.csv")
    assert len(scores) == 60 and scores.trial.tolist() == list(range(229, 289))
    assert scores.plan_sha256.eq(b.digest((HERE / "PLAN.txt").read_bytes())).all()
    monthly = pd.read_csv(HERE / "monthly.csv")
    old = pd.read_csv(HERE.parent / "phase5/direction.csv").replace({"ALL": "Pooled"})
    checks = pd.read_csv(HERE / "checks.csv")
    assert len(checks) == 768 and checks.shock.all()
    records = []
    for lead in LEADS:
        f = pd.read_csv(HERE / f"folds-{lead}.csv")
        assert (
            len(f) == 538
            and (f.fit_through < f.calibration).all()
            and (f.calibration < f.selection).all()
            and (f.selection < f.test).all()
        )
        for left, right in [
            ("fit_end", "cal_call"),
            ("cal_end", "selection_call"),
            ("selection_end", "first_test_call"),
        ]:
            assert (f[right] - f[left] >= f.h).all()
        for row in f.itertuples():
            assert row.threshold == b.CUT[np.argmax(json.loads(row.selection_totals))]
            assert row.scale == b.TEMP[np.argmin(json.loads(row.cal_losses))]
        d = pd.read_parquet(CACHE / f"pred-{lead}.pq")
        assert len(d) == 166650 and (d.t + d.h <= b.STOP).all()
        assert not d.duplicated(["market", "h", "t"]).any()
        assert (
            d.groupby(["market", "h", "month"]).t.min() - lead
        ).to_dict() == f.set_index(["market", "h", "test"]).first_test_call.to_dict()
        p = d[["p_flat", "p_down", "p_up"]].values
        np.testing.assert_allclose(p.sum(1), 1)
        np.testing.assert_array_equal(
            np.where(p.max(1) >= d.threshold, b.CL[p.argmax(1)], 0), d.selective
        )
        d["pnl"] = (
            np.where(d.tie, -d.barrier, d.ret * d.selective)
            - 12
            - d.funding * d.selective
        )
        for r in scores[scores.lead == lead].itertuples():
            q = d[d.h == r.h]
            if r.market != "Pooled":
                q = q[q.market == r.market]
            a = q[q.selective != 0]
            v = a.pnl.dropna()
            assert len(q) == r.n and len(a) == r.calls and len(v) == r.priced
            np.testing.assert_allclose(
                [v.mean(), (a.y == a.selective).mean(), len(a) / len(q)],
                [r.net_bp, r.accuracy, r.coverage],
                equal_nan=True,
            )
            if lead == 60:
                prev = old[(old.market == r.market) & (old.h == r.h)].iloc[0]
                np.testing.assert_allclose(
                    [r.net_bp, r.calls, r.accuracy],
                    [prev.net_bp, prev.calls, prev.accuracy],
                    equal_nan=True,
                )
            m = monthly[
                (monthly.market == r.market)
                & (monthly.h == r.h)
                & (monthly.lead == lead)
            ].sort_values("month")
            total = a.groupby("month").pnl.sum().reindex(m.month, fill_value=0)
            np.testing.assert_allclose(total, m.net, atol=1e-7)
            assert r.positive == (total > 0).sum() and r.months == len(total)
            gates = [
                r.net_bp > 0 and r.lo > 0,
                r.margin_lo > 0 and r.matched_lo > 0,
                r.positive >= 0.7 * r.months and total.sum() > total.max(),
                r.holm <= 0.05,
                r.weeks >= r.required_observed,
            ]
            assert gates == [r.g1, r.g2, r.g3, r.g4, r.g5] and all(gates) == r.all_five
            active = int((m.priced > 0).sum())
            records.append(
                dict(
                    trial=r.trial,
                    market=r.market,
                    h=r.h,
                    lead=lead,
                    active=active,
                    months=r.months,
                    required=int(np.ceil(0.7 * r.months)),
                    filter_possible=active >= 0.7 * r.months,
                )
            )
    assert (scores.holm_floor > 0.05).all() and (scores.runs == 199).all()
    pd.DataFrame(records).to_csv(HERE / "month_coverage.csv", index=False)
    print("Verified 60 cells, 2152 folds, 666600 decisions and 768 future-data checks.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    verify()
