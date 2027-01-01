import hashlib, json, zipfile, threading, time, requests, io, csv
from pathlib import Path
import concurrent.futures as cf
import xml.etree.ElementTree as ET
import pandas as pd

L = Path("local")
L.mkdir(exist_ok=True)
S = ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]
BASE = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
tls = threading.local()


def get(url, params=None):
    if not hasattr(tls, "session"):
        tls.session = requests.Session()
    for i in range(4):
        try:
            r = tls.session.get(url, params=params, timeout=20)
            if r.status_code == 429:
                time.sleep(int(r.headers.get("Retry-After", 10)))
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == 3:
                raise
            time.sleep(2**i)


def listing(s, f):
    prefix = f"data/futures/um/{f}/metrics/{s}/"
    params = {"prefix": prefix}
    result = []
    while True:
        xml = ET.fromstring(get(BASE, params).content)
        items = xml.findall("{*}Contents")
        for item in items:
            k = item.findtext("{*}Key")
            if not k.endswith(".zip"):
                continue
            date = k.split("metrics-")[-1][:-4]
            if "2020-01" <= date < ("2026-12-31" if f == "daily" else "2026-12"):
                result.append(
                    (
                        s,
                        date,
                        k,
                        item.findtext("{*}LastModified"),
                        int(item.findtext("{*}Size")),
                    )
                )
        if xml.findtext("{*}IsTruncated") != "true":
            break
        params["marker"] = items[-1].findtext("{*}Key")
    return result


def read(row):
    s, d, k, stamp, n = row
    p = L / k.split("/")[-1]
    url = "https://data.binance.vision/" + k
    data = p.read_bytes() if p.exists() else get(url).content
    digest = hashlib.sha256(data).hexdigest()
    assert len(data) == n
    if old.get((s, d), {}).get("sha256") != digest:
        assert get(url + ".CHECKSUM").text.split()[0] == digest
    if not p.exists():
        p.write_bytes(data)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert len(z.namelist()) == 1
        rows = list(
            csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode("utf-8-sig")))
        )
    obs = [
        (r["create_time"], r["sum_open_interest"])
        for r in rows
        if r["symbol"] == s and r["create_time"].startswith(d)
    ]
    obs.sort()
    return [
        s,
        d,
        k,
        stamp,
        digest,
        old.get((s, d), {}).get("updated", "")
        if old.get((s, d), {}).get("sha256") == digest
        else "",
        len(obs),
        len(set(x[0] for x in obs)),
        *(list(obs[0] + obs[-1]) if obs else [""] * 4),
    ]


if __name__ == "__main__":
    old = {}
    with zipfile.ZipFile(Path.home() / "Downloads/Phase3-20261231-185613.zip") as z:
        for k in z.namelist():
            if (
                k.startswith("inputs/")
                and k.endswith(".json")
                and k.split("/")[1][:7] in S
            ):
                for x in json.loads(z.read(k)):
                    if x["feed"] == "metrics":
                        old[x["market"], x["date"]] = x
    with cf.ThreadPoolExecutor(10) as pool:
        files = list(
            pool.map(
                lambda x: listing(*x), [(s, f) for s in S for f in ("daily", "monthly")]
            )
        )
        pd.DataFrame(
            [
                (s, f, len(a), a[0][1] if a else "", a[-1][1] if a else "")
                for (s, f), a in zip(
                    [(s, f) for s in S for f in ("daily", "monthly")], files
                )
            ],
            columns=["symbol", "frequency", "files", "first", "last"],
        ).to_csv("inventory.csv", index=False)
        with open("metrics.csv", "w", newline="") as out:
            w = csv.writer(out)
            w.writerow(
                "symbol date key modified sha256 previous_modified rows unique first oi_first last oi_last".split()
            )
            for i, r in enumerate(pool.map(read, sum(files[::2], []))):
                w.writerow(r)
                if i % 100 == 0:
                    out.flush()
                    print(i, flush=True)
