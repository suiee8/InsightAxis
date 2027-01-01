"""Prepare market inputs without generating setup signals or scoring an outcome."""

import pandas as pd, numpy as np, zipfile, hashlib, io, json
from pathlib import Path
import sys

sys.path.insert(0, "../stageB")
from checks import aggregate

L = Path("local")
L.mkdir(exist_ok=True)
home = Path.home() / "Downloads"
p2 = zipfile.ZipFile(home / "Phase2-20261231-185607.zip")
p3 = zipfile.ZipFile(home / "Phase3-20261231-185613.zip")
m2 = json.loads(Path("../stageB/sources.json").read_text())
m3 = json.loads(p3.read("manifest.json"))


def read(z, man, k):
    data = z.read(k)
    assert hashlib.sha256(data).hexdigest() == man[k]
    return pd.read_parquet(io.BytesIO(data))


bars = pd.read_csv("../stageB/local/bars.csv", float_precision="round_trip")
states = pd.read_csv("../stageB/states.csv", float_precision="round_trip")
oi = pd.read_csv("../stageA/daily.csv")
out = []
for s, b in bars.groupby("market"):
    keys = sorted(k for k in m2 if k.startswith("minutes/" + s))
    x = pd.concat([read(p2, m2, k) for k in keys]).sort_index()
    f = pd.concat(
        [read(p3, m3, k.replace("minutes/", "inputs/")) for k in keys]
    ).sort_index()
    idx = np.arange(b.end.min() - 240, 29977920)
    assert x.index.is_unique and f.index.is_unique
    x = x.reindex(idx)
    f = f.reindex(idx)
    hr = pd.DataFrame(index=idx[::60] + 60)
    op = x.open.to_numpy()
    cl = x.close.to_numpy()
    hi = x.high.to_numpy()
    lo = x.low.to_numpy()
    funding = x.funding.to_numpy()
    good = x.active.eq(True).to_numpy().reshape(-1, 60).all(1)
    hr["r"] = np.where(good, np.log(cl[59::60] / op[::60]), np.nan)
    hr["sd"] = hr.r.shift().rolling(24).std()

    def agg(k):
        return f[k].to_numpy().reshape(-1, 60).sum(1)

    hr["share"] = agg("buy") / agg("volume")
    tr = pd.Series(agg("trades"), index=hr.index)
    hr["intensity"] = (1 + tr) / (1 + tr.rolling(12).sum() / 12)
    v = oi[(oi.symbol == s) & oi.usable].sort_values(["known", "end"])
    v = v[v.end == v.end.cummax()]
    j = np.searchsorted(v.known, hr.index, side="right") - 1
    hr["oi"] = np.where(
        (j >= 0) & (hr.index - v.end.values[j] <= 4320), v.log_change.values[j], np.nan
    )
    controls = ["original60", "ungated", "majority", "previous", "momentum4", "logit"]
    old = pd.read_parquet(
        f"../phase5f/local/{s}-60.parquet", columns=["call"] + controls
    ).set_index("call")
    for w, h in [(240, 1440), (1440, 7200)]:
        d = aggregate(b, w)[["end", "o", "h", "l", "c", "n"]]
        d = d.merge(
            states[(states.market == s) & (states.minutes == w)][
                ["end", "atr", "segment"]
            ],
            on="end",
            validate="1:1",
        )
        d = d.join(hr, on="end").join(old, on="end")
        d["market"] = s
        d["width"] = w
        # Compact path index for fixed symmetric distance, independent of side or setup.
        # Preserve first passage offsets for both sides, first missing minute and funding updates.
        records = []
        for t, atr in zip(d.end, d.atr):
            i = t + 60 - idx[0]
            if i + h > len(x) or not atr > 0:
                records.append((np.nan,) * 6)
                continue

            def first(mask):
                return mask.argmax() if mask.any() else h

            top = hi[i : i + h]
            bottom = lo[i : i + h]
            records.append(
                (
                    op[i],
                    cl[i + h - 1],
                    first(top >= op[i] + atr),
                    first(bottom <= op[i] - atr),
                    first(~(np.isfinite(top) & np.isfinite(bottom))),
                    i,
                )
            )
        d[["entry", "terminal", "up_at", "down_at", "gap_at", "offset"]] = records
        out.append(d)
    np.savez_compressed(
        L / (s + ".npz"),
        index=np.flatnonzero(funding != 0).astype("int32"),
        rate=funding[funding != 0],
    )
    print(s, flush=True)
pd.concat(out, ignore_index=True).to_parquet(
    L / "input.parquet", compression="zstd", index=False
)
