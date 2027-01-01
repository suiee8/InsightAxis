from evaluate import *


def causal():
    for k, v in json.loads(Path("dependencies.json").read_text()).items():
        assert hashlib.sha256((ROOT.parent / k).read_bytes()).hexdigest() == v
    for s in markets:
        z = pd.read_parquet(cache / f"{s}.parquet")
        f = pd.read_parquet(inputs.L / f"{s}.parquet")
        for h in g.b.H:
            for rule in sources:
                if rule == "flow" and s.startswith("XA"):
                    continue
                d = attach(s, h, rule, f, z)
                assert (d.call + 60 == d.t).all() and (d.t + h <= inputs.STOP).all()
                cutoff = d.call.iloc[len(d) // 2]
                z2 = z.copy()
                z2.loc[z2.index > cutoff - 120, "r"] = 12345
                z2["state"] = classify(z2.r)
                f2 = f.copy()
                f2.loc[f2.index > cutoff - 120, :] = 12345
                probe = attach(s, h, rule, f2, z2)
                cols = ["original", "aged", "state"] + states
                pd.testing.assert_frame_equal(
                    d.loc[d.call <= cutoff, cols], probe.loc[probe.call <= cutoff, cols]
                )
                assert d[states].ne(0).sum(axis=1).le(1).all()
                assert (
                    d[states].sum(axis=1).eq(d.original.where(d.state.notna(), 0)).all()
                )
                for row in d.iloc[:: max(1, len(d) // 25)].itertuples():
                    r = z.r.loc[row.t : row.t + h - 60]
                    assert len(r) == h // 60
                    np.testing.assert_allclose(
                        row.hold, r.mean(skipna=False), atol=1e-8, equal_nan=True
                    )
    print(
        "Checked dependency hashes, causal cutoffs, notice, regime partitions and return windows"
    )


def results():
    a = pd.read_csv("scores.csv")
    q = pd.read_csv("decay.csv")
    r = pd.read_csv("registry.csv")
    m = pd.read_csv("monthly.csv")
    assert (
        len(a) == 324
        and len(q) == 54
        and len(r) == 843
        and r.trial.tolist() == list(range(1, 844))
    )
    assert len(pd.read_csv("comparisons.csv")) == 324 * 13
    assert len(r.tail(420).query("status=='unavailable'")) == 42
    np.testing.assert_allclose(r.p[:423], pd.read_csv(G / "registry.csv").p)
    ix = r.p.argsort().to_numpy()
    np.testing.assert_allclose(
        r.holm_843.values[ix],
        np.minimum(1, np.maximum.accumulate(r.p.values[ix] * np.arange(843, 0, -1))),
    )
    for t in [a, q]:
        np.testing.assert_allclose(t.p, (1 + t.exceedances) / 20000)
        np.testing.assert_allclose(t.holm_843, r.holm_843.to_numpy()[t.trial - 1])
    prev = pd.read_csv(G / "scores.csv")
    cols = ["rule", "h", "market"]
    z = a[a.scenario.eq("original")].merge(prev, on=cols, validate="1:1")
    assert len(z) == 54
    for k in [
        "calls",
        "priced",
        "weeks",
        "positive",
        "months",
        "net_bp",
        "lo",
        "hi",
        "matched_lo",
        "margin_lo",
    ]:
        np.testing.assert_allclose(z[k + "_x"], z[k + "_y"], equal_nan=True, atol=1e-7)
    np.testing.assert_allclose(q.notice - q["first"], q.gap, atol=1e-7, equal_nan=True)
    monthly = m.groupby(keys)
    for t in a.itertuples():
        d = monthly.get_group(tuple(getattr(t, k) for k in keys))
        assert (
            len(d) == t.months
            and d.priced.sum() == t.priced
            and d.calls.sum() == t.calls
        )
        if t.priced:
            np.testing.assert_allclose(
                [t.gross_bp - 12 - t.funding_bp, d.net.sum() / t.priced],
                t.net_bp,
                atol=1e-7,
            )
        checks = [
            t.net_bp > 0 and t.lo > 0,
            t.margin_lo > 0 and t.matched_lo > 0,
            10 * (d.net > 0).sum() >= 7 * t.months and d.net.sum() > d.net.max(),
            t.holm_843 <= 0.05,
            t.weeks >= t.required_observed,
        ]
        assert checks == [t.g1, t.g2, t.g3, t.g4, t.g5] and all(checks) == t.all_five
        if t.market == "Pooled":
            part = a[
                (a.rule == t.rule)
                & (a.h == t.h)
                & (a.market != "Pooled")
                & (a.scenario == t.scenario)
            ]
            assert part.calls.sum() == t.calls
            np.testing.assert_allclose(
                (part.priced * part.net_bp).sum(), d.net.sum(), atol=1e-6
            )
    print(
        "Verified 54 Phase 5G replays, pooled P&L, months, adjusted p-values and all five gates"
    )


if __name__ == "__main__":
    causal()
    results()
