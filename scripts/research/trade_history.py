"""Independent, offline USD-M trade history. No ledger or model writes."""

import argparse
import hashlib
import shutil
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

ROOT = Path("data/trade-history")
SYMBOLS = ("BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT")
FIRST = date(2026, 11, 1)
BASE = "https://data.binance.vision/data/futures/um/daily/aggTrades/"
MIB = 1024**2


def fetch(url, limit):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=60) as response:
                if response.geturl() != url:
                    raise ValueError("unexpected redirect")
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise ValueError("size limit")
                return data
        except (OSError, HTTPException) as exc:
            if (
                attempt == 3
                or isinstance(exc, HTTPError)
                and exc.code in (403, 404, 451)
            ):
                raise
            time.sleep(2 ** (attempt + 1))


def atomic(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(raw)
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def archive(symbol, day):
    if symbol not in SYMBOLS or not FIRST <= day < datetime.now(UTC).date():
        raise ValueError("ineligible trade archive")
    name = f"{symbol}-aggTrades-{day}.zip"
    path = ROOT / symbol / name
    url = BASE + symbol + "/" + name
    checksum = path.with_suffix(".zip.CHECKSUM")
    expected = (
        checksum.read_bytes() if checksum.exists() else fetch(url + ".CHECKSUM", 512)
    )
    digest, label = expected.decode("ascii").split()
    if label.lstrip("*") != name:
        raise ValueError("wrong source name")
    if shutil.disk_usage(".").free < 4 * 1024 * MIB:
        raise OSError("disk reserve")
    if path.exists():
        with path.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != digest:
                raise ValueError("source digest mismatch")
        return path, digest
    raw = fetch(url, 192 * MIB)
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("source digest mismatch")
    if not path.exists():
        atomic(path, raw)
    if not checksum.exists():
        atomic(checksum, expected)
    return path, digest


def run(start, end, worker):
    if not FIRST <= start < end <= datetime.now(UTC).date() or (end - start).days > 90:
        raise ValueError("choose up to 90 closed UTC days")
    jobs = [
        (s, end - timedelta(days=i + 1))
        for i in range((end - start).days)
        for s in SYMBOLS
    ]

    def task(job):
        s, d = job
        try:
            return worker(s, d)
        except Exception as exc:
            print(s, d, type(exc).__name__, str(exc)[:120], flush=True)
            return None

    with ThreadPoolExecutor(4 if worker is archive else 2) as pool:
        results = []
        for i, result in enumerate(pool.map(task, jobs), 1):
            if result is not None:
                results.append(result)
            if i % 16 == 0 or i == len(jobs):
                print(f"{i}/{len(jobs)} checked, {len(results)} passed", flush=True)
    return results, len(jobs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=date.fromisoformat, required=True)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    passed, expected_count = run(args.start, args.end, archive)
    raise SystemExit(int(len(passed) != expected_count))
