import requests, threading, hashlib, time, concurrent.futures as c, pandas as pd
from pathlib import Path

L = Path("local")
L.mkdir(exist_ok=True)
tls = threading.local()


def get(url):
    if not hasattr(tls, "s"):
        tls.s = requests.Session()
    for i in range(3):
        try:
            r = tls.s.get(url, timeout=16)
            if r.status_code in (403, 404):
                break
            if r.status_code == 429:
                time.sleep(int(r.headers.get("Retry-After", 10)))
            r.raise_for_status()
            return r.content
        except requests.RequestException:
            time.sleep(i + 1)
    raise IOError(url)


def download(k):
    p = L / k.split("/")[-1]
    if "klines" in k:
        p = L / (("spot-" if "/spot/" in k else "um-") + p.name)
    url = "https://data.binance.vision/" + k
    try:
        ck = p.with_suffix(".sha256")
        sha = (
            ck.read_text()
            if ck.exists()
            else get(url + ".CHECKSUM").decode().split()[0]
        )
        data = p.read_bytes() if p.exists() else get(url)
        assert hashlib.sha256(data).hexdigest() == sha
        if not p.exists():
            p.write_bytes(data)
        ck.write_text(sha)
        return k, sha
    except Exception as e:
        print("error", k, repr(e), flush=True)
        return k, ""


if __name__ == "__main__":
    keys = []
    for f, dates in [
        (
            "monthly",
            pd.date_range("2020-01-01", "2026-11-01", freq="MS").strftime("%Y-%m"),
        ),
        ("daily", pd.date_range("2026-12-01", "2026-12-30").strftime("%Y-%m-%d")),
    ]:
        for d in dates:
            for m in ["BTCUSDT", "ETHUSDT"]:
                for kind in ["spot", "futures/um"]:
                    keys.append(f"data/{kind}/{f}/klines/{m}/1h/{m}-1h-{d}.zip")
    keys += sorted(
        [k for k in pd.read_csv("objects.csv").key if "bookDepth" in k],
        key=lambda k: k[-14:],
    )
    with c.ThreadPoolExecutor(12) as pool:
        rows = []
        for i, x in enumerate(pool.map(download, keys)):
            rows.append(x)
            if i % 100 == 0:
                print(i, time.ctime(), flush=True)
    pd.DataFrame(rows, columns=["key", "sha256"]).to_csv("receipts.csv", index=False)
