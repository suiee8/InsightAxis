"""Chronologically separate, external checks. No foreign quote becomes a Binance fill."""

import csv
import gzip
import hashlib
import io
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from urllib.request import urlopen

import numpy as np
from expanded_history import OUT, digest, request
from quant_archive import epoch

EXTRA = OUT / "external"
KRAKEN = "tppetrov/kraken-ohlcvt-close-prices"
KR_REV = "05fa7940bc749ae64d8620682233468a58bcf470"
KR_HASH = "a97074e39f94cd9fc9539a0085b493d8f350f9daaff4480cb27efbbc1d3ca17f"
STAMP = "mrorigo/btc_bitstamp_1min"
STAMP_REV = "ddbcccbde41ee091c7fc187a7c979f15b1543965"
STAMP_HASH = "f1f7ac05bae91911673dff036fcb596a1f27ff4659d54a9538153d5c71331654"
STAMP_FILE = "bitstampUSD_1-min_data_2012-01-01_to_2021-03-31.csv"


def bitstamp():
    EXTRA.mkdir(exist_ok=True, parents=True)
    path = EXTRA / STAMP_FILE
    if not path.exists():
        temp = path.with_suffix(".part")
        h = hashlib.sha256()
        with (
            urlopen(
                f"https://huggingface.co/datasets/{STAMP}/resolve/{STAMP_REV}/{STAMP_FILE}",
                timeout=90,
            ) as f,
            temp.open("wb") as out,
        ):
            while blob := f.read(1024**2):
                if out.tell() + len(blob) > 317526599:
                    raise ValueError("Unexpected Bitstamp size")
                out.write(blob)
                h.update(blob)
        if h.hexdigest() != STAMP_HASH:
            raise ValueError("Bitstamp source drift")
        temp.replace(path)
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != STAMP_HASH:
            raise ValueError("Bitstamp cache changed")
    return path


def quarter(args):
    year, q, checks = args
    if not (2013 <= year <= 2021 and 1 <= q <= 4):
        raise ValueError("Out of range")
    url = f"https://huggingface.co/datasets/{KRAKEN}/resolve/{KR_REV}/"
    base = f"data/{year}/{year}-Q{q}"

    def read(suffix):
        name = base + suffix
        p = EXTRA / name.split("/")[-1]
        b = p.read_bytes() if p.exists() else request(url + name, 10_000_000)
        expected = checks[name]
        actual = (
            digest(b)
            if len(expected) == 64
            else hashlib.sha1(
                f"blob {len(b)}\0".encode() + b, usedforsecurity=False
            ).hexdigest()
        )
        if actual != expected:
            raise ValueError("Changed Kraken quarter")
        if not p.exists():
            p.write_bytes(b)
        return b

    catalogue = json.loads(read(".catalog.json"))
    raw = read(".bin")
    if (
        catalogue["year"] != year
        or catalogue["quarter"] != q
        or catalogue["format_version"] != 1
    ):
        raise ValueError("Wrong Kraken partition")
    out = {}
    for s, key in [("BTCUSDT", "1h/XBTUSD"), ("ETHUSDT", "1h/ETHUSD")]:
        if key not in catalogue["entries"]:
            continue
        r = catalogue["entries"][key]
        part = raw[r["offset"] : r["offset"] + r["length"]]
        if digest(part) != r["sha256"]:
            raise ValueError("Close member integrity")
        with gzip.GzipFile(fileobj=io.BytesIO(part)) as stream:
            payload = stream.read(200000)
        rows = np.array(
            [
                [int(row["timestamp"]) * 1000, float(row["close"])]
                for row in csv.DictReader(io.StringIO(payload.decode()))
            ]
        )
        start = date(year, 3 * q - 2, 1)
        end = date(year + q // 4, 3 * q % 12 + 1, 1)
        if (
            len(rows) != r["rows"]
            or not np.isfinite(rows).all()
            or np.any(rows[:, 1] <= 0)
            or np.any(np.diff(rows[:, 0]) <= 0)
            or rows[0, 0] < epoch(start)
            or rows[-1, 0] >= epoch(end)
            or np.any(rows[:, 0] % 3600000)
        ):
            raise ValueError("Bad hourly close series")
        out[s] = rows
    return out


def kraken():
    EXTRA.mkdir(exist_ok=True, parents=True)
    index = EXTRA / "kraken-checks.json"
    if index.exists():
        checks = json.loads(index.read_text())
    else:
        d = json.loads(
            request(
                f"https://huggingface.co/api/datasets/{KRAKEN}/revision/{KR_REV}?blobs=true",
                2000000,
            )
        )
        if d["sha"] != KR_REV:
            raise ValueError("Revision mismatch")
        checks = {
            x["rfilename"]: x.get("lfs", {}).get("sha256") or x["blobId"]
            for x in d["siblings"]
            if x["rfilename"].startswith("data/") and x["rfilename"] < "data/2022/"
        }
    if digest(json.dumps(checks, sort_keys=True).encode()) != KR_HASH:
        raise ValueError("New external price catalogue")
    if not index.exists():
        index.write_text(json.dumps(checks, sort_keys=True))
    jobs = [
        (year, q, checks)
        for year in range(2013, 2022)
        for q in range(1, 5)
        if year > 2013 or q >= 3
    ]
    with ThreadPoolExecutor(3) as pool:
        chunks = list(pool.map(quarter, jobs))
    return {
        s: np.vstack([part[s] for part in chunks if s in part])
        for s in ["BTCUSDT", "ETHUSDT"]
    }


if __name__ == "__main__":
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(bitstamp)
        second = pool.submit(kraken)
        print("External minute file", first.result().stat().st_size, flush=True)
        for k, v in second.result().items():
            print(k, len(v), flush=True)
