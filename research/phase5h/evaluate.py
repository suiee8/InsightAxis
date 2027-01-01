from prepare import *

keys = ["rule", "h", "market", "scenario"]


def attach(s, h, rule, f, z):
    d = g.panel(s, h, rule, f)
    d["original"] = d.selective
    d["aged"] = g.decide(
        rule, f[rule].reindex(d.call - 180).to_numpy(), d.previous.to_numpy()
    )
    d["state"] = z.state.reindex(d.call - 120).to_numpy()
    for j, k in enumerate(states):
        d[k] = d.original.where(d.state == j, 0)
    for k, col, t in [
        ("notice", "r", d.call),
        ("first", "r", d.t),
        ("hold", str(h), d.t),
    ]:
        d[k] = z[col].reindex(t).to_numpy()
    return d


def timing(d):
    z = d.dropna(subset=["notice", "first", "hold"])
    dist = np.zeros(g.b.R)
    for month, p in z.groupby("month"):
        perm, ids = g.b.orders(p.t.to_numpy(), inputs.minute(month + "-01"))
        gap = (p.notice - p["first"]).to_numpy()
        dist += (gap[perm] @ p.original.to_numpy())[ids]
    return dist


def diagnostic(d, dist, w, day):
    z = d[d.original.ne(0)].dropna(subset=["notice", "first", "hold"])
    v = z[["notice", "first", "hold"]].to_numpy() * z.original.to_numpy()[:, None]
    a = np.zeros((w.shape[1], 4))
    np.add.at(a, z.t.to_numpy() // 1440 - day, np.column_stack([np.ones(len(v)), v]))
    boot = w @ a
    with np.errstate(invalid="ignore", divide="ignore"):
        x = boot[:, 1:] / boot[:, [0]]
        avg = v.sum(0) / len(v)
    np.testing.assert_allclose(dist[0], (v[:, 0] - v[:, 1]).sum(), atol=1e-6)
    result = dict(calls=int(d.original.ne(0).sum()), paired=len(v))
    for k, m, y in zip(
        ["notice", "first", "hold", "gap"],
        [*avg, avg[0] - avg[1]],
        [*x.T, x[:, 0] - x[:, 1]],
    ):
        result[k] = m
        result[k + "_lo"], result[k + "_hi"] = g.interval(y)
    return result


def run():
    assert grid.equals(pd.read_csv("registration.csv"))
    past = pd.read_csv(G / "registry.csv").drop(columns="holm_423")
    assert len(past) == 423
    day, w = g.draws()
    rows = []
    diag = []
    monthly = []
    controls = []
    fs = {s: pd.read_parquet(inputs.L / f"{s}.parquet") for s in markets}
    zs = {s: pd.read_parquet(cache / f"{s}.parquet") for s in markets}
    for rule in sources:
        for h in g.b.H:
            parts = {
                s: attach(s, h, rule, fs[s], zs[s])
                for s in markets
                if not (rule == "flow" and s.startswith("XA"))
            }
            for test in tests:
                total = np.zeros(g.b.R)
                for s in [*parts, "Pooled"]:
                    if s == "Pooled":
                        d = pd.concat(parts.values(), ignore_index=True)
                        dist = total
                    else:
                        d = parts[s]
                        d["selective"] = d[test] if test != "decay" else d.original
                        dist = timing(d) if test == "decay" else g.placebo(d)
                        total += dist
                    hits = (dist[1:] >= dist[0] - 1e-8).sum()
                    meta = dict(rule=rule, scenario=test)
                    null = dict(exceedances=hits, p=(hits + 1) / g.b.R)
                    if test == "decay":
                        diag.append(
                            dict(
                                **meta,
                                market=s,
                                h=h,
                                **null,
                                **diagnostic(d, dist, w, day),
                            )
                        )
                        continue
                    c = []
                    m = []
                    row = g.statistics(d, 60, s, h, day, w, c, m)
                    np.testing.assert_allclose(
                        dist[0] / d.funding.notna().sum(),
                        row["net_opportunity_bp"],
                        atol=1e-8,
                    )
                    row.update(**meta, **null)
                    rows.append(row)
                    monthly.append(m[0].assign(**meta))
                    controls.extend(dict(**r, **meta) for r in c)
            print(rule, h, flush=True)
    a = pd.DataFrame(rows)
    q = pd.DataFrame(diag)
    pvals = pd.concat([a[keys + ["p"]], q[keys + ["p"]]])
    ledger = grid.merge(pvals, on=keys, how="left", validate="1:1")
    ledger["status"] = np.select(
        [ledger.p.isna(), ledger.scenario.eq("decay")],
        ["unavailable", "diagnostic"],
        "tested",
    )
    ledger["phase"] = "5H"
    ledger["p"] = ledger.p.fillna(1.0)
    ledger = pd.concat([past, ledger], ignore_index=True)
    ledger["holm_843"] = g.b.holm(ledger.p.to_numpy())

    def match(x):
        return x.merge(
            ledger.tail(420)[keys + ["trial", "holm_843"]], on=keys, validate="1:1"
        )

    a = match(a)
    q = match(q)
    a["g4"] = a.holm_843 <= 0.05
    a["all_five"] = a[["g1", "g2", "g3", "g4", "g5"]].all(axis=1)
    a["eligible_candidate"] = a.all_five & a.history.eq("exploratory")
    assert len(a) == 324 and len(q) == 54
    for name, df in [
        ("scores", a),
        ("decay", q),
        ("monthly", pd.concat(monthly)),
        ("comparisons", pd.DataFrame(controls)),
        ("registry", ledger),
    ]:
        df.to_csv(name + ".csv", index=False)
    print(a[["g1", "g2", "g3", "g4", "g5", "all_five"]].sum())


if __name__ == "__main__":
    with g.threadpool_limits(limits=1):
        run()
