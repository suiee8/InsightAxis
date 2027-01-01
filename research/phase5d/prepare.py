from pathlib import Path
import io, json, sys, zipfile
from hashlib import sha256
import pandas as pd
import numpy as np
from features import design

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "phase5"))
import replay_source as base

HERE = Path(__file__).resolve().parent
CACHE = HERE / "local"
LEADS = [5, 15, 30, 60]
FIELDS = ["x" + str(i) for i in range(31)]


def read5(archive, key):
    b = archive.read("Phase5-20261231-192139/" + key)
    assert sha256(b).hexdigest() == manifest[key]
    return pd.read_parquet(io.BytesIO(b))


manifest = json.loads((HERE.parent / "phase5/manifest.json").read_bytes())


def compute(s, z, g, m, macro):
    cut = z.t.to_numpy() - z.lead.to_numpy()
    i = cut - g.index[0]
    assert i.min() >= 720 and i.max() <= len(g)
    start = g.open.to_numpy()[i[:, None] - [60, 120, 240, 480, 720]]
    end = g.close.to_numpy()[i - 1, None]
    assert np.isfinite(start).all() and np.isfinite(end).all(), (
        s,
        g.index.min(),
        cut.min(),
        cut.max(),
    )
    code = (end > start) @ (1 << np.arange(5))
    return design(s, z.assign(code=code), g, m, macro), code


def build():
    assert __debug__
    CACHE.mkdir(exist_ok=True)
    base.receipts = {}
    src = base.Source(base.P2)
    aux = base.Source(base.P3)
    macro = []
    for j, kind in enumerate(["usd", "yield10"]):
        m = aux.parquet("inputs/" + kind + ".parquet").sort_values("known")
        m["change"] = 100 * m.value.pct_change() if not j else 5 * m.value.diff()
        macro.append(m[m.known.diff() <= [14, 50][j] * 1440].dropna())
    checks = []
    with zipfile.ZipFile(
        base.ROOT / "drive-download-20261231T213026Z-1-001.zip"
    ) as archive:
        for s in base.MARKETS:
            metrics = pd.DataFrame()
            tail = (
                src.parquet("minutes/" + s + "-2019-12.parquet").tail(1500)
                if s in base.MARKETS[:2]
                else pd.DataFrame()
            )
            for k in sorted(k for k in manifest if k.startswith("training/" + s)):
                name = k.split("/")[1]
                mo = name[8:15]
                z = read5(archive, k)
                assert (z.t + z.h <= base.STOP).all()
                minute = src.parquet("minutes/" + name)
                g = minute.join(aux.parquet("inputs/" + name), how="outer")
                if s == "ETHUSDT":
                    g = g.join(
                        src.parquet("minutes/" + name.replace("ETH", "BTC"))[
                            ["open", "close"]
                        ].add_prefix("b")
                    )
                g = pd.concat([tail, g])
                g = g.reindex(
                    np.arange(
                        min(g.index.min(), int(z.t.min()) - 780), g.index.max() + 1
                    )
                )
                tail = g.tail(1500).copy()
                m = aux.parquet(
                    "inputs/" + name.replace(".parquet", ".metrics.parquet")
                )
                if len(m):
                    metrics = pd.concat([metrics, m], ignore_index=True)
                grid = pd.concat(
                    [z[["t", "h"]].assign(lead=l) for l in LEADS], ignore_index=True
                )
                x, code = compute(s, grid, g, metrics, macro)
                np.testing.assert_allclose(
                    x[-len(z) :], z[FIELDS], atol=1e-6, err_msg=name
                )
                np.testing.assert_array_equal(code[-len(z) :], z.code)
                # A change to any minute from the decision onward must have no effect.
                # Delay every later release by excluding it entirely.
                for j, l in enumerate(LEADS):
                    ix = j * len(z) + len(z) // 2
                    row = grid.iloc[[ix]]
                    cut = int(row.t.iloc[0]) - l
                    past = lambda f: f[f.known <= cut] if len(f) else f
                    alt = g.copy()
                    alt.loc[cut:, alt.columns.difference(["active"])] = 123456.0
                    xx, cc = compute(
                        s, row, alt, past(metrics), [past(q) for q in macro]
                    )
                    np.testing.assert_allclose(x[ix], xx[0], atol=1e-6)
                    assert code[ix] == cc[0]
                    checks.append(
                        dict(market=s, month=mo, lead=l, rows=len(z), shock=True)
                    )
                labels = ["t", "h", "y", "ret", "tie", "barrier", "funding"]
                out = pd.concat([z[labels]] * 4, ignore_index=True)
                out["lead"] = grid.lead
                out["code"] = code
                out[FIELDS] = x
                path = CACHE / name
                out.to_parquet(path, index=False, compression="zstd")
                if mo.endswith("12"):
                    print(s, mo, flush=True)
    assert len(checks) == 768
    pd.DataFrame(checks).to_csv(HERE / "checks.csv", index=False)
    (HERE / "features.json").write_text(
        json.dumps(
            {
                p.name: sha256(p.read_bytes()).hexdigest()
                for p in sorted(CACHE.glob("*.parquet"))
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    build()
