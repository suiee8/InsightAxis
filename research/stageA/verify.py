from pathlib import Path
import pandas as pd, numpy as np, json, zipfile, hashlib, io


def verify():
    a = pd.read_csv("hourly.csv")
    assert len(a) == 129529 and not a.different.any()
    daily = pd.read_csv("daily.csv")
    for s, g in a.groupby("market"):
        v = daily[daily.symbol.eq(s) & daily.usable].sort_values("known")
        it = iter(v.itertuples())
        r = next(it, None)
        last = None
        vals = []
        for t in g.call_utc_min:
            while r and r.known <= t:
                if last is None or r.end > last.end:
                    last = r
                r = next(it, None)
            vals.append(last.log_change if last and t - last.end <= 4320 else np.nan)
        np.testing.assert_allclose(vals, g.log_change, equal_nan=True, atol=1e-12)
    man = json.loads(Path("../phase5c/manifest.json").read_text())
    old = []
    with zipfile.ZipFile(
        Path.home() / "Downloads/Phase5C-20261231-201527-20261231T211020Z-1-001.zip"
    ) as z:
        for k in z.namelist():
            short = k.split("/", 1)[-1]
            if short.startswith("predictions/"):
                b = z.read(k)
                assert hashlib.sha256(b).hexdigest() == man[short]
                old.append(
                    pd.read_parquet(
                        io.BytesIO(b),
                        columns=["market", "h", "call_utc_min", "x13", "x15"],
                    ).query("h==60")
                )
    d = a.merge(
        pd.concat(old), on=["market", "h", "call_utc_min", "x15"], validate="1:1"
    )
    assert len(d) == len(a)
    np.testing.assert_allclose(
        np.clip(d.log_change.fillna(0) * 10, -3, 3), d.x13, atol=1e-7, rtol=1e-6
    )
    assert ((d.x13 < 0) == (d.log_change < 0)).all()
    assert (
        hashlib.sha256(Path("stage.py").read_text().encode()).hexdigest()
        == json.loads(Path("runtime.json").read_text())["source"]
    )
    print(
        "Hourly values, signs, missing flags and streaming availability match", len(a)
    )


if __name__ == "__main__":
    verify()
