import urllib.request as u, xml.etree.ElementTree as et, concurrent.futures as c
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent


def inventory(pair):
    kind, s = pair
    path = f"data/futures/um/daily/{kind}/{s}/"
    url = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?prefix=" + path
    marker = ""
    keys = []
    while True:
        b = et.fromstring(u.urlopen(url + marker, timeout=25).read())
        files = b.findall("{*}Contents")
        keys.extend(
            (f.findtext("{*}Key"), int(f.findtext("{*}Size")))
            for f in files
            if f.findtext("{*}Key").endswith(".zip")
            and f.findtext("{*}Key")[-14:-4] < "2026-12-31"
        )
        if (
            b.findtext("{*}IsTruncated") != "true"
            or files[-1].findtext("{*}Key")[-14:-4] > "2026-12-31"
            and ".CHECKSUM" not in files[-1].findtext("{*}Key")
        ):
            break
        marker = "&marker=" + files[-1].findtext("{*}Key")
    print(kind, s, len(keys), keys[:1], keys[-1:], flush=True)
    return dict(
        kind=kind,
        market=s,
        url=url,
        files=len(keys),
        first=keys[0][0][-14:-4] if keys else "",
        last=keys[-1][0][-14:-4] if keys else "",
        bytes=sum(n for k, n in keys),
    ), keys


if __name__ == "__main__":
    with c.ThreadPoolExecutor(5) as pool:
        results = list(
            pool.map(
                inventory,
                [
                    (k, s + "USDT")
                    for k in [
                        "bookDepth",
                        "liquidationSnapshot",
                        "bookTicker",
                        "liquidationOrders",
                    ]
                    for s in ["BTC", "ETH", "XAU", "XAG"]
                ],
            )
        )
    pd.DataFrame([r for r, k in results]).to_csv(ROOT / "inventory.csv", index=False)
    pd.DataFrame([x for r, k in results for x in k], columns=["key", "size"]).to_csv(
        ROOT / "objects.csv", index=False
    )
