"""Offline-only minute quotes and spot bars. Never read the sealed period."""

import argparse
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import polars as pl
from dukascopy_history import METALS, REPO, REV, check_manifest, digest, months, read
from quant_archive import ROOT, epoch, load

OUT = ROOT / "expanded"
UNTIL = date(2025, 3, 1)
MINUTE = 60000
CRYPTO = ("BTCUSDT", "ETHUSDT")
MIRRORS = {
    "XAUUSD": (
        "bunqi/OANDA_XAUUSD_Gold",
        "3b2c751e94a0bb45dd527554014d522bf3ebd7fd",
        "51ff5c293f042b14e4c6b97a6182e8554ef33353e2d23d3fef17b119e00c38d3",
    ),
    "XAGUSD": (
        "bunqi/OANDA_XAGUSD_Silver",
        "a4228cf84dc277d0d0fa2cb3926036f26a597643",
        "376c1174b10ef29d6173d1087ac16ae9c01006f5b1267e95cf5a9220368beca8",
    ),
}


def periods(source, symbol):
    if source == "dukascopy" and symbol in METALS:
        yield from months()
        return
    if source == "oanda" and symbol in METALS:
        start = date(2006, 3, 1)
    elif source == "binance" and symbol in CRYPTO:
        start = date(2017, 8, 1)
    else:
        raise ValueError("Incompatible market and archive")
    while start < UNTIL:
        end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield start, end
        start = end


def location(source, symbol, start):
    if start not in dict(periods(source, symbol)):
        raise ValueError("Unapproved month")
    return OUT / source / f"{symbol}-{start:%Y-%m}.npz"


def request(url, limit):
    for i in range(5):
        try:
            with urlopen(url, timeout=70) as f:
                b = f.read(limit + 1)
            if len(b) > limit:
                raise ValueError("Response too large")
            return b
        except OSError as exc:
            if i == 4 or (
                isinstance(exc, HTTPError) and exc.code < 500 and exc.code != 429
            ):
                raise
            retry = (
                exc.headers.get("Retry-After", "") if isinstance(exc, HTTPError) else ""
            )
            time.sleep(max(int(retry) if retry.isdigit() else 0, 2 ** (i + 1)))


def manifest(source, symbol):
    scope = list(periods(source, symbol))
    if source == "binance":
        meta = json.loads((ROOT / "coverage-1m.json").read_bytes())[symbol]["receipts"]
        return {r["period"]: r["sha256"] for r in meta if r["period"] < str(UNTIL)[:7]}
    if source == "dukascopy":
        # The original index fixes all 220 source digests, independent of the network.
        records = [read(s, t)[2] for s in METALS for t, _ in scope]
        check_manifest(records)
        return {
            f"data/{symbol}/{r['name']}.parquet": r["source"]
            for r in records
            if r["name"].startswith(symbol + "_")
        }
    repo, revision, expected = MIRRORS[symbol]
    cache = OUT / f"{symbol}-oanda.json"
    names = [
        f"1/{repo.split('/')[1]}_1_{start}_to_{end - timedelta(days=1)}.parquet"
        for start, end in scope
    ]
    if cache.exists():
        checks = json.loads(cache.read_bytes())
    else:
        info = json.loads(
            request(
                f"https://huggingface.co/api/datasets/{repo}/revision/{revision}?blobs=true",
                5_000_000,
            )
        )
        if info["sha"] != revision:
            raise ValueError("Revision changed")
        files = {r["rfilename"]: r for r in info["siblings"]}
        checks = {name: files[name]["lfs"]["sha256"] for name in names}
    if (
        set(checks) != set(names)
        or digest(json.dumps(checks, sort_keys=True).encode()) != expected
    ):
        raise ValueError("Unexpected metal quote index")
    if not cache.exists():
        cache.write_text(json.dumps(checks, sort_keys=True))
    return checks


def quotes(t, bid, ask):
    if not len(t) or np.any(np.diff(t) < 0) or np.any(bid <= 0) or np.any(ask < bid):
        raise ValueError("Quote order or spread")
    b = (t // MINUTE) * MINUTE
    starts = np.r_[0, np.flatnonzero(np.diff(b)) + 1]
    ends = np.r_[starts[1:], len(t)] - 1
    mid = (bid.astype(float) + ask) / 2000

    def ohlc(x):
        return [
            x[starts],
            np.maximum.reduceat(x, starts),
            np.minimum.reduceat(x, starts),
            x[ends],
        ]

    return np.column_stack(
        [b[starts], *ohlc(mid), *ohlc(bid / 1000), *ohlc(ask / 1000)]
    )


def validate(rows, source, start, end):
    expected = {"binance": 7, "oanda": 6, "dukascopy": 13}[source]
    if not len(rows) or rows.shape[1] != expected or not np.isfinite(rows).all():
        raise ValueError("Incomplete minute data")
    t = rows[:, 0]
    if (
        t[0] < epoch(start)
        or t[-1] >= epoch(end)
        or np.any(t % MINUTE)
        or np.any(np.diff(t) <= 0)
    ):
        raise ValueError("Invalid minute grid")
    for i in [1, 5, 9] if source == "dukascopy" else [1]:
        o, h, low, close = rows[:, i : i + 4].T
        if (
            np.any(low <= 0)
            or np.any(h < np.maximum(o, close))
            or np.any(low > np.minimum(o, close))
        ):
            raise ValueError("Invalid OHLC")
    if source == "dukascopy":
        if np.any(rows[:, 5:9] > rows[:, 1:5]) or np.any(rows[:, 1:5] > rows[:, 9:13]):
            raise ValueError("Crossed OHLC")
    elif np.any(rows[:, 5] < 0):
        raise ValueError("Invalid volume")


def cached(source, symbol, start, expected=None):
    path = location(source, symbol, start)
    metadata = json.loads(path.with_suffix(".json").read_bytes())
    raw = path.read_bytes()
    if (
        metadata["key"] != path.stem
        or metadata["source"] != source
        or metadata["sha256"] != digest(raw)
        or (expected and metadata["raw"] != expected)
    ):
        raise ValueError("Changed historical input")
    with np.load(io.BytesIO(raw), allow_pickle=False) as data:
        a = data["bars"]
    validate(a, source, start, dict(periods(source, symbol))[start])
    if len(a) != metadata["minutes"]:
        raise ValueError("Minute count mismatch")
    return a, metadata


def fetch_month(source, symbol, start, files):
    path = location(source, symbol, start)
    end = dict(periods(source, symbol))[start]
    period = f"{start:%Y-%m}"
    if source == "binance":
        expected = files.get(period)
        if start.year >= 2018 and not expected:
            raise ValueError("Unregistered crypto month")
    else:
        repo, revision = (REPO, REV) if source == "dukascopy" else MIRRORS[symbol][:2]
        name = (
            f"data/{symbol}/{symbol}_{period}.parquet"
            if source == "dukascopy"
            else f"1/{repo.split('/')[1]}_1_{start}_to_{end - timedelta(days=1)}.parquet"
        )
        expected = files[name]
    if path.with_suffix(".json").exists():
        return cached(source, symbol, start, expected)[1]
    if source == "binance":
        sha, values, rejected = load(
            symbol, "1m", ("monthly", period, start, end), download=start.year < 2018
        )
        if expected and expected != sha:
            raise ValueError("Archive changed")
        a = np.asarray(values)
        count = len(values) + rejected
    else:
        raw = request(
            f"https://huggingface.co/datasets/{repo}/resolve/{revision}/{name}",
            64 * 1024**2,
        )
        sha = digest(raw)
        if sha != expected:
            raise ValueError("Historical quote checksum")
        cols = (
            ["timestamp", "bid", "ask"]
            if source == "dukascopy"
            else ["time", "open", "high", "low", "close", "volume"]
        )
        frame = pl.read_parquet(io.BytesIO(raw), columns=cols)
        if any(frame.null_count().row(0)):
            raise ValueError("Null prices")
        count = len(frame)
        if source == "dukascopy":
            ts = frame["timestamp"].dt.epoch("ms").to_numpy()
            a = quotes(ts, frame["bid"].to_numpy(), frame["ask"].to_numpy())
            old_t, old_c, meta = read(symbol, start)
            q = a[:, 0].astype(np.int64) // 900000 * 900000
            last = np.flatnonzero(np.r_[np.diff(q) != 0, True])
            if (
                count != meta["ticks"]
                or not np.array_equal(q[last], old_t)
                or not np.array_equal(a[last, 4], old_c)
            ):
                raise ValueError("Quarter-hour close mismatch")
        else:
            a = frame.select(cols).to_numpy().astype(float)
            a[:, 0] *= 1000
    validate(a, source, start, end)
    path.parent.mkdir(exist_ok=True, parents=True)
    partial = path.with_suffix(".part")
    with partial.open("wb") as f:
        np.savez_compressed(f, bars=a)
    meta = {
        "source": source,
        "key": path.stem,
        "raw": sha,
        "sha256": digest(partial.read_bytes()),
        "observations": count,
        "minutes": len(a),
    }
    partial.replace(path)
    partial.write_text(json.dumps(meta, sort_keys=True))
    partial.replace(path.with_suffix(".json"))
    return meta


def import_all(source, workers):
    OUT.mkdir(exist_ok=True, parents=True)
    symbols = CRYPTO if source == "binance" else METALS
    records = {}
    failed = []
    indices = {s: manifest(source, s) for s in symbols}
    jobs = [(s, a) for a, _ in periods(source, symbols[0]) for s in symbols]
    with ThreadPoolExecutor(workers) as pool:
        tasks = {
            pool.submit(fetch_month, source, s, a, indices[s]): (s, a) for s, a in jobs
        }
        for i, task in enumerate(as_completed(tasks), start=1):
            s, a = tasks[task]
            try:
                item = task.result()
                records[item["key"]] = item
            except (ValueError, OSError, pl.exceptions.PolarsError) as exc:
                print(source, s, a, str(exc)[:150], flush=True)
                failed.append((s, str(a)))
            if i % 10 == 0 or i == len(jobs):
                print(source, i, "/", len(jobs), "failed", len(failed), flush=True)
    if failed:
        raise ValueError(f"{len(failed)} failed partitions, first: {failed[:5]}")
    (OUT / f"{source}.json").write_text(json.dumps(records, sort_keys=True, indent=2))
    print(source, sum(r["minutes"] for r in records.values()), "minutes", flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", choices=["binance", "oanda", "dukascopy"])
    cli.add_argument("--workers", type=int, choices=[1, 2, 3, 4], default=2)
    args = cli.parse_args()
    import_all(args.source, args.workers)
