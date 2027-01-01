"""Construct hourly inputs without opening any return labels."""

from pathlib import Path
import numpy as np
import pandas as pd
import json, hashlib
from concurrent.futures import ProcessPoolExecutor

L = Path("local")
M = ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]
S = ["flow", "venue", "liquidations", "imbalance", "liquidity"]


def minute(d):
    return pd.Timestamp(d).value // 60000000000


STOP = minute("2026-12-31")


def depth(p):
    df = pd.read_csv(p, usecols=["timestamp", "percentage", "notional"])
    d = df[df.percentage.abs() == 1].copy()
    d = d[~d.duplicated(["timestamp", "percentage"], keep=False)]
    d = (
        d.pivot(index="timestamp", columns="percentage", values="notional")
        .reindex(columns=[-1, 1])
        .dropna()
    )
    d = d[(d > 0).all(axis=1) & np.isfinite(d).all(axis=1)]
    dt = pd.to_datetime(d.index, format="mixed")
    start = minute(p.stem[-10:])
    t = dt.as_unit("ns").asi8 // 60000000000
    d = d[(t >= start) & (t < start + 1440) & (t % 60 >= 50)].copy()
    d.index = (
        pd.to_datetime(d.index, format="mixed").as_unit("ns").asi8 // 3600000000000 * 60
    )
    d = d.groupby(level=0).last()
    return [(int(i), a, b) for i, a, b in d.itertuples(name=None)]


def books():
    cache = L / "depth.json"
    raw = json.loads(cache.read_text()) if cache.exists() else {}
    files = [
        p
        for p in sorted(L.glob("*-bookDepth-*.zip"))
        if p.name not in raw and p.with_suffix(".sha256").exists()
    ]
    with ProcessPoolExecutor(4) as pool:
        for j, (p, data) in enumerate(zip(files, pool.map(depth, files, chunksize=8))):
            raw[p.name] = data
            if j % 500 == 0:
                cache.write_text(json.dumps(raw))
    cache.write_text(json.dumps(raw))
    return raw


def bars(p):
    d = pd.read_csv(p, header=None, skiprows=0, dtype=str)
    d = d[d[0].str.isnumeric()].copy()
    t = d[0].astype("int64")
    scale = np.where(t >= 10**15, 60000000, 60000)
    full = (t % (scale * 60) == 0) & ((d[6].astype("int64") + 1 - t) == scale * 60)
    v = d[5].astype(float)
    buy = d[9].astype(float)
    r = np.log(d[4].astype(float) / d[1].astype(float)) * 1e4
    ok = full & (v > 0) & (buy >= 0) & (buy <= v) & np.isfinite(r)
    return pd.DataFrame({"t": t // scale, "pressure": 2 * buy / v - 1, "r": r})[ok]


def klines(s, kind):
    files = sorted(L.glob(f"{kind}-{s}-1h-*.zip"))
    if not files:
        return pd.DataFrame(columns=["pressure", "r"], dtype=float)
    d = pd.concat([bars(p) for p in files]).set_index("t").sort_index()
    assert d.index.is_unique and d.index.max() < STOP
    return d


def venue(s):
    rows = [
        r
        for p in L.glob(f"bybit-{s}-*.json")
        for r in json.loads(p.read_bytes())["result"]["list"]
    ]
    if not rows:
        return pd.Series(dtype=float)
    d = pd.DataFrame(rows).astype(float)
    assert (d[0] % 3600000 == 0).all()
    d.index = d[0].astype("int64") // 60000
    assert d.index.is_unique and d.index.max() < STOP
    return (1e4 * np.log(d[4] / d[1])).where(d[5] > 0)


def forced(s):
    files = sorted(L.glob(f"liq-{s}-*.csv.gz"))
    if not files:
        return pd.Series(dtype=float)
    d = pd.concat([pd.read_csv(p) for p in files], ignore_index=True).drop_duplicates()
    if d.empty:
        return pd.Series(dtype=float)
    assert d.symbol.eq(s).all() and d.side.isin(["buy", "sell"]).all()
    t = (
        d[["timestamp", "local_timestamp"]].max(axis=1).astype("int64")
        // 3600000000
        * 60
    )
    assert t.max() < STOP
    amt = (d.price * d.amount).where((d.price > 0) & (d.amount > 0))
    return (amt * d.side.map({"buy": 1, "sell": -1})).groupby(t).sum() / amt.groupby(
        t
    ).sum()


def features(s, raw):
    idx = pd.RangeIndex(minute("2020-01-01"), STOP, 60, name="hour")
    a = klines(s, "um")
    z = klines(s, "spot")
    y = venue(s)
    q = forced(s)
    b = (
        pd.DataFrame(
            [r for k, v in raw.items() if k.startswith(s) for r in v],
            columns=["t", "bid", "ask"],
        )
        .set_index("t")
        .reindex(idx)
    )
    total = b.bid + b.ask
    med = total.shift().rolling(168, min_periods=144).median()
    f = pd.DataFrame(index=idx)
    f["flow"] = z.pressure - a.pressure
    f["venue"] = y - a.r
    f["liquidations"] = q
    f["imbalance"] = (b.bid - b.ask) / total
    f["liquidity"] = total / med
    f = f.replace([np.inf, -np.inf], np.nan)
    f.to_parquet(L / f"{s}.parquet")
    for k, x in dict(um=a.r, spot=z.r, bybit=y, **{k: f[k] for k in S}).items():
        ix = x.dropna().sort_index().index
        if len(ix):
            n = (ix[-1] - ix[0]) // 60 + 1
            yield [
                s,
                k,
                pd.to_datetime(ix[0], unit="m"),
                pd.to_datetime(ix[-1], unit="m"),
                len(ix),
                n - len(ix),
            ]
        else:
            yield [s, k, None, None, 0, None]


if __name__ == "__main__":
    raw = books()
    df = pd.DataFrame(
        [r for s in M for r in features(s, raw)],
        columns=[
            "market",
            "feed",
            "first_utc",
            "last_utc",
            "hours",
            "absent_inside_span",
        ],
    )
    df.to_csv("coverage.csv", index=False)
    print(df.to_string(index=False))
