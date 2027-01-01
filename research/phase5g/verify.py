from score import *
import hashlib
from scipy.stats import norm


def verify_raw():
    assert (
        hashlib.sha256(Path("PROTOCOL.md").read_bytes()).hexdigest()
        == "3b11457894cffdef90efc7b6fb6d8ee14db253cc4ec007d59b733205622a9203"
    )
    for filename in ("receipts.csv", "metals.csv", "external.csv"):
        f = pd.read_csv(filename)
        for row in f.itertuples():
            if filename == "external.csv":
                p = L / row.file
                if pd.isna(row.sha256):
                    assert (
                        row.file
                        in [
                            "liq-XAUUSDT-2025-12.csv.gz",
                            "liq-XAGUSDT-2025-12.csv.gz",
                            "liq-XAGUSDT-2026-01.csv.gz",
                        ]
                        and not p.exists()
                    )
                    continue
            else:
                name = row.key.split("/")[-1]
                prefix = (
                    ("spot-" if "/spot/" in row.key else "um-")
                    if "klines" in row.key
                    else ""
                )
                p = L / (prefix + name)
            assert hashlib.sha256(p.read_bytes()).hexdigest() == row.sha256, p
    print("Source hashes verified")


def verify():
    r = pd.read_csv("registry.csv")
    z = pd.read_csv("scores.csv")
    m = pd.read_csv("monthly.csv")
    c = pd.read_csv("comparisons.csv")
    assert (
        len(r) == 423
        and len(z) == 69
        and len(c) == 69 * 13
        and len(r.query("status=='unavailable' and phase=='5G'")) == 11
    )
    np.testing.assert_allclose(r.p[:343], pd.read_csv("../phase5f/registry.csv").p)
    ix = r.p.argsort().values
    corrected = np.minimum(
        1, np.maximum.accumulate(r.p.values[ix] * np.arange(423, 0, -1))
    )
    np.testing.assert_allclose(r.holm_423.values[ix], corrected)
    for row in z.itertuples():
        t = m[(m.rule == row.rule) & (m.h == row.h) & (m.market == row.market)]
        assert (
            len(t) == row.months
            and t.calls.sum() == row.calls
            and t.priced.sum() == row.priced
        )
        assert row.positive == (t.net > 0).sum()
        g = [
            row.net_bp > 0 and row.lo > 0,
            row.margin_lo > 0 and row.matched_lo > 0,
            row.positive * 10 >= 7 * row.months and t.net.sum() > t.net.max(),
            corrected[np.where(ix == row.trial - 1)[0][0]] <= 0.05,
            row.weeks >= row.required_observed,
        ]
        assert g == [row.g1, row.g2, row.g3, row.g4, row.g5] and all(g) == row.all_five
        if row.priced:
            np.testing.assert_allclose(
                [row.gross_bp - 12 - row.funding_bp, t.net.sum() / row.priced],
                row.net_bp,
                atol=1e-8,
            )
        if row.market == "Pooled":
            group = z[(z.rule == row.rule) & (z.h == row.h) & (z.market != "Pooled")]
            assert row.calls == group.calls.sum()
            np.testing.assert_allclose(
                (group.net_bp * group.priced).sum(), t.net.sum(), atol=1e-6
            )
            continue
        f = pd.read_parquet(L / f"{row.market}.parquet")
        d = panel(row.market, row.h, row.rule, f)
        cutoff = d.call.iloc[len(d) // 2]
        f.loc[
            f.index > cutoff - (1560 if row.rule == "liquidations_lag24" else 120)
        ] = np.nan
        test = panel(row.market, row.h, row.rule, f)
        assert d.selective[d.call <= cutoff].equals(test.selective[d.call <= cutoff])
        a = d[(d.selective != 0) & d.funding.notna()]
        pnl = (
            np.where(a.tie, -a.barrier, a.ret * a.selective)
            - a.funding * a.selective
            - 12
        )
        np.testing.assert_allclose(
            pnl.groupby(a.month).sum().reindex(t.month, fill_value=0), t.net, atol=1e-7
        )
        n = pnl.index.size
        if n and pnl.mean() > 0:
            need = max(
                2,
                np.ceil(
                    ((norm.isf(0.025 / 423) + norm.ppf(0.8)) * pnl.std() / pnl.mean())
                    ** 2
                ),
            )
            assert need == row.required_observed
    print("Registry, timing, monthly P&L, pooling and gates verified")


if __name__ == "__main__":
    verify_raw()
    verify()
