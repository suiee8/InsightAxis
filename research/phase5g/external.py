from fetch import *
import json


def task(x):
    s, d, kind = x
    end = min(d + pd.offsets.MonthBegin(), pd.Timestamp("2026-12-31"))
    a = d.value // 1000000
    b = end.value // 1000000 - 1
    if kind == "bybit":
        url = f"https://api.bybit.com/v5/market/kline?category=linear&symbol={s}&interval=60&start={a}&end={b}&limit=1000"
        p = L / f"bybit-{s}-{d:%Y-%m}.json"
    else:
        url = f"https://datasets.tardis.dev/v1/binance-futures/liquidations/{d:%Y/%m}/01/{s}.csv.gz"
        p = L / f"liq-{s}-{d:%Y-%m}.csv.gz"
    try:
        data = p.read_bytes() if p.exists() else get(url)
        if kind == "bybit":
            r = json.loads(data)
            assert r["retCode"] == 0 and r["result"]["symbol"] == s, r.get("retMsg")
            assert all(a <= int(row[0]) <= b for row in r["result"]["list"])
        else:
            assert data[:2] == b"\x1f\x8b"
        p.write_bytes(data)
        return url, p.name, hashlib.sha256(data).hexdigest()
    except Exception as e:
        print(x, repr(e), flush=True)
        return url, p.name, ""


jobs = [
    (s + "USDT", d, k)
    for s in ["BTC", "ETH", "XAU", "XAG"]
    for d in pd.date_range(
        "2025-12-01" if s.startswith("X") else "2020-01-01", "2026-12-01", freq="MS"
    )
    for k in ["bybit", "liq"]
]
with c.ThreadPoolExecutor(5) as pool:
    pd.DataFrame(pool.map(task, jobs), columns=["url", "file", "sha256"]).to_csv(
        "external.csv", index=False
    )
    keys = [
        f"data/futures/um/daily/klines/{s}/1h/{s}-1h-{d:%Y-%m-%d}.zip"
        for s in ["XAUUSDT", "XAGUSDT"]
        for d in pd.date_range(
            "2025-12-11" if s.startswith("XAU") else "2026-01-07", "2026-12-30"
        )
    ]
    pd.DataFrame(pool.map(download, keys), columns=["key", "sha256"]).to_csv(
        "metals.csv", index=False
    )
