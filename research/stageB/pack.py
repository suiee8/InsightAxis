"""Lossless time bucketing of existing minute inputs, excluding outcomes."""

import pandas as pd, numpy as np, hashlib, zipfile, json, io
from pathlib import Path

out = Path("local")
out.mkdir(exist_ok=True)
hashes = json.loads(Path("../phase5/sources.json").read_text())["sha256"]
rows = []
receipts = {}
with zipfile.ZipFile(Path.home() / "Downloads/Phase2-20261231-185607.zip") as z:
    for sym in ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]:
        for m in pd.period_range(
            "2026-01" if sym.startswith("XA") else "2020-01", "2026-12", freq="M"
        ):
            k = f"minutes/{sym}-{m}.parquet"
            data = z.read(k)
            assert hashlib.sha256(data).hexdigest() == hashes[k]
            receipts[k] = hashes[k]
            d = pd.read_parquet(
                io.BytesIO(data), columns=["open", "high", "low", "close", "active"]
            )
            first = m.start_time.value // 60000000000
            stop = (
                min((m + 1).start_time.value, pd.Timestamp("2026-12-31").value)
                // 60000000000
            )
            assert d.index.is_unique and d.index.min() >= first and d.index.max() < stop
            d = d.reindex(range(first, stop))
            p = d[["open", "high", "low", "close"]]
            d["valid"] = (
                d.active.eq(True)
                & np.isfinite(p).all(axis=1)
                & p.gt(0).all(axis=1)
                & d.high.ge(p.max(axis=1))
                & d.low.le(p.min(axis=1))
            )
            bars = d.groupby(d.index // 240 * 240 + 240).agg(
                o=("open", "first"),
                h=("high", "max"),
                l=("low", "min"),
                c=("close", "last"),
                n=("valid", "sum"),
            )
            bars.loc[bars.n < 240, ["o", "h", "l", "c"]] = np.nan
            rows.append(bars.rename_axis("end").reset_index().assign(market=sym))
pd.concat(rows).to_csv(out / "bars.csv", index=False)
Path("sources.json").write_text(json.dumps(receipts, indent=1))
print(len(receipts), "verified input partitions")
