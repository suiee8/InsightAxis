"""Package historical inputs only. Never extract returns, labels or settlement columns."""

import pandas as pd, numpy as np, hashlib, io, json, zipfile
from pathlib import Path

home = Path.home() / "Downloads"
hist = Path("../phase5c")
manifest = json.loads((hist / "manifest.json").read_text())
for k in ["InsightAxis-Phase5C-Replay.ipynb", "PLAN.txt", "REPORT.md"]:
    assert hashlib.sha256((hist / k).read_bytes()).hexdigest() == manifest[k], k
frames = []
with zipfile.ZipFile(home / "Phase5C-20261231-201527-20261231T211020Z-1-001.zip") as z:
    for name in z.namelist():
        k = name.split("/", 1)[-1]
        if not k.startswith("predictions/"):
            continue
        data = z.read(name)
        assert hashlib.sha256(data).hexdigest() == manifest[k]
        df = pd.read_parquet(
            io.BytesIO(data), columns=["market", "month", "call_utc_min", "h", "x15"]
        )
        frames.append(df[df.h == 60])
assert len(frames) == 180
d = pd.concat(frames).sort_values(["market", "call_utc_min"])
assert (d.call_utc_min + 120 <= int(pd.Timestamp("2026-12-31").timestamp() / 60)).all()
d.to_csv("local/grid.csv", index=False)
f = []
for s in ["BTCUSDT", "ETHUSDT"]:
    for mo in ["2023-12", "2024-01"]:
        p = Path("../phase5g/local") / f"um-{s}-1h-{mo}.zip"
        df = pd.read_csv(
            p,
            header=None,
            skiprows=1,
            usecols=[0, 1, 2, 3, 4, 5, 8, 9],
            names=["t", "o", "high", "low", "c", "volume", "count", "buy"],
        )
        df["symbol"] = s
        assert len(df) == 744 and df.t.max() < 1798675200000
        f.append(df)
pd.concat(f).to_csv("local/bars.csv", index=False)
print(len(d), len(f))
with zipfile.ZipFile(home / "Phase3-20261231-185613.zip") as z:
    feats = []
    for s in ["BTCUSDT", "ETHUSDT"]:
        for mo in ["2023-12", "2024-01"]:
            a = pd.read_parquet(
                io.BytesIO(z.read(f"features/{s}-{mo}.parquet")),
                columns=["t", "h", "x9", "x10", "x11", "x12"],
            )
            a = a[a.h == 60].copy()
            a["t"] = (a.t - 120) * 60000
            a["symbol"] = s
            feats.append(a)
pd.concat(f).merge(
    pd.concat(feats), how="left", on=["t", "symbol"], validate="1:1"
).to_csv("local/bars.csv", index=False)
