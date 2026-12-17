"""Cache UTC 15-minute Dukascopy midquote closes for offline research only."""

import hashlib
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import polars as pl
from quant_archive import ROOT, epoch

CACHE = ROOT / "dukascopy"
REPO = "Henrik404/dukascopy-ticks"
REV = "5b39dfc0a8f0eb7196bf092807aba9a15912d54a"
MANIFEST = "f92cd80c1f6269ae8bf58860fdaac775102d57bc1580739fc68c22d445d469a3"
SOURCE = f"https://huggingface.co/datasets/{REPO}/resolve/{REV}"
METALS = ("XAUUSD", "XAGUSD")
STEP = 900000


def months():
    for year in range(2016, 2026):
        for month in range(1, 13):
            start = date(year, month, 1)
            if start >= date(2025, 3, 1):
                return
            yield start, date(year + month // 12, month % 12 + 1, 1)


def get(url, limit):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=60) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError("Oversized response")
            return data
        except OSError as exc:
            if attempt == 2 or isinstance(exc, HTTPError) and exc.code < 500:
                raise
            time.sleep(2**attempt)


def compact(t, bid, ask, lo, hi):
    if (
        not len(t)
        or t.min() < lo
        or t.max() >= hi
        or np.any(np.diff(t) < 0)
        or np.any(bid <= 0)
        or np.any(ask < bid)
    ):
        raise ValueError("Invalid quote or timestamps")
    bucket = t // STEP * STEP
    last = np.flatnonzero(np.r_[np.diff(bucket) != 0, True])
    return bucket[last], (bid[last].astype(float) + ask[last]) / 2000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def process(job):
    symbol, start, end, meta = job
    name = f"{symbol}_{start:%Y-%m}"
    if (
        symbol not in METALS
        or dict(months()).get(start) != end
        or meta["rfilename"] != f"data/{symbol}/{name}.parquet"
        or not 0 < meta["size"] <= 64 * 1024**2
    ):
        raise ValueError("Invalid source partition")
    path = CACHE / (name + ".npz")
    receipt = path.with_suffix(".json")
    expected = meta["lfs"]["sha256"]
    if receipt.exists():
        read(symbol, start)
        if json.loads(receipt.read_bytes())["source"] != expected:
            raise ValueError("Source drift")
        return
    raw = get(SOURCE + "/" + meta["rfilename"], meta["size"])
    if digest(raw) != expected:
        raise ValueError("Parquet digest mismatch")
    frame = pl.read_parquet(io.BytesIO(raw), columns=["timestamp", "bid", "ask"])
    if any(frame.null_count().row(0)):
        raise ValueError("Null quotes")
    t = frame["timestamp"].dt.epoch("ms").to_numpy()
    ts, close = compact(
        t, frame["bid"].to_numpy(), frame["ask"].to_numpy(), epoch(start), epoch(end)
    )
    np.savez_compressed(path, ts=ts, close=close)
    receipt.write_text(
        json.dumps(
            {
                "source": expected,
                "revision": REV,
                "name": name,
                "sha256": digest(path.read_bytes()),
                "ticks": len(t),
                "bars": len(ts),
            }
        )
    )
    print(name, len(ts), flush=True)


def read(symbol, start):
    if symbol not in METALS or start not in dict(months()):
        raise ValueError("Ineligible partition")
    name = f"{symbol}_{start:%Y-%m}"
    record = json.loads((CACHE / (name + ".json")).read_bytes())
    raw = (CACHE / (name + ".npz")).read_bytes()
    if (
        record["revision"] != REV
        or record["name"] != name
        or digest(raw) != record["sha256"]
    ):
        raise ValueError("Changed cache")
    with np.load(io.BytesIO(raw), allow_pickle=False) as data:
        ts, close = data["ts"], data["close"]
        if (
            len(ts) != record["bars"]
            or not len(ts)
            or ts.min() < epoch(start)
            or ts.max() >= epoch(dict(months())[start])
        ):
            raise ValueError("Invalid cache bounds")
        return ts, close, record


def check_manifest(records):
    checks = {r["name"]: r["source"] for r in records}
    if digest(json.dumps(checks, sort_keys=True).encode()) != MANIFEST:
        raise ValueError("Unexpected Dukascopy source list")


def fetch():
    CACHE.mkdir(exist_ok=True, parents=True)
    url = f"https://huggingface.co/api/datasets/{REPO}/revision/{REV}?blobs=true"
    info = json.loads(get(url, 2000000))
    if info["sha"] != REV:
        raise ValueError("Changed revision")
    files = {r["rfilename"]: r for r in info["siblings"]}
    jobs = [
        (s, start, end, files[f"data/{s}/{s}_{start:%Y-%m}.parquet"])
        for start, end in reversed(list(months()))
        for s in METALS
    ]
    check_manifest(
        [
            {"name": f"{s}_{start:%Y-%m}", "source": meta["lfs"]["sha256"]}
            for s, start, _, meta in jobs
        ]
    )
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(process, jobs))


if __name__ == "__main__":
    fetch()
