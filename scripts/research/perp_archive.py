"""Receipt-gated Phase 23 importer. Run from repository root, separately from A1."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from zipfile import BadZipFile, ZipFile

os.environ.setdefault("POLARS_MAX_THREADS", "1")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "evidence"))
from archive_inputs import A1_EXCLUDED_ARCHIVE_KEYS, CANDLE_FLAGS, FUNDING_FLAGS
from audit_import import check_parquet
from binance_import import DAY, FORMAT, SOURCE, STEPS, Partition, convert, epoch_ms, month_after, sha256
from quant_archive import BUDGET, INTERVALS

# Extend the converter in the isolated research process without changing frozen A1 sources.
STEPS.update({tf: INTERVALS[tf] for tf in ("5m", "15m")})
ROOT = Path("data/quant-research/phase23")
SYMBOLS = ("BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT")
TF = ("5m", "15m", "1h", "4h", "1d")
DENY = date(2025, 3, 1), date(2026, 11, 1)
FIRST = date(2019, 1, 1)
LOCAL = threading.local()


def identity(symbol):
    return "binance/um/" + symbol[:-4] + "/USDT:USDT"


def allow(p):
    if (p.symbol not in SYMBOLS or p.market != "um" or p.key in A1_EXCLUDED_ARCHIVE_KEYS
            or p.start < (FIRST if p.symbol in SYMBOLS[:2] else DENY[1])
            or not p.start < p.end <= datetime.now(UTC).date()
            or p.start < DENY[1] and p.end > DENY[0]):
        raise ValueError("forbidden partition")
    month = p.start.day == 1 and p.end == month_after(p.start)
    day = p.end == p.start + DAY
    if not ((p.dataset == "klines" and p.interval in TF and (month or day))
            or (p.dataset == "metrics" and p.interval == "none" and day)
            or (p.dataset == "fundingRate" and p.interval == "none" and month)):
        raise ValueError("unknown bounds or partition type")


def plan(symbol, until, kind):
    for start, stop in [(DENY[1], until), (FIRST, min(until, DENY[0]))]:
        if start == FIRST and symbol in SYMBOLS[2:]:
            continue
        while start < stop:
            monthly = kind != "metrics" and month_after(start) <= stop
            end = month_after(start) if monthly else start + DAY
            if monthly or kind != "fundingRate":
                p = Partition(symbol, "um", "klines" if kind in TF else kind,
                              kind if kind in TF else "none", start, end)
                allow(p)
                yield p
            start = end


def source(p):
    allow(p)
    if p.dataset == "klines" and p.end == p.start + DAY:
        return (f"{SOURCE}futures/um/daily/klines/{p.symbol}/{p.interval}/"
                f"{p.symbol}-{p.interval}-{p.start}.zip")
    return p.url


def location(p):
    allow(p)
    return ROOT / p.key / str(p.end)


def request(url):
    for attempt in range(3):
        if attempt:
            time.sleep(2 ** attempt)
        conn = getattr(LOCAL, "conn", None) or HTTPSConnection("data.binance.vision", timeout=20)
        try:
            conn.request("GET", url.removeprefix("https://data.binance.vision"),
                         headers={"User-Agent": "InsightAxis public research"})
            response = conn.getresponse()
            raw = response.read(4 * 1024**2 + 1)
            if len(raw) > 4 * 1024**2:
                raise ValueError("oversize")
            if response.status == 200:
                LOCAL.conn = conn
                return raw
            if response.status not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise ValueError(f"http_{response.status}")
        except (OSError, HTTPException):
            if attempt == 2:
                raise ValueError("transport") from None
        finally:
            if conn is not getattr(LOCAL, "conn", None):
                conn.close()
        LOCAL.conn = None
        conn.close()


def validated(p):
    folder = location(p)
    rec = json.loads((folder / "receipt.json").read_text())
    if (rec["url"] != source(p) or rec["key"] != p.key or rec["end"] != str(p.end)
            or rec["format"] != FORMAT or rec["instrument"] != identity(p.symbol)):
        raise ValueError("receipt_scope")
    if rec["status"] in ("verified", "flagged"):
        if (not rec["verified"] or rec["source_sha256"] != rec["checksum"]
                or not rec["parquet_sha256"] or check_parquet(folder, rec["parquet_sha256"])):
            raise ValueError("receipt_integrity")
    return rec


def fetch_pair(p):
    folder = location(p)
    if (folder / "receipt.json").exists():
        rec = validated(p)
        if rec["status"] in ("verified", "flagged", "http_404"):
            return None
    url = source(p)
    try:
        fields = request(url + ".CHECKSUM").decode("ascii").split()
        filename = url.split("/")[-1]
        if len(fields) != 2 or fields[1].lstrip("*") != filename:
            return "checksum_name"
        raw = request(url)
        if hashlib.sha256(raw).hexdigest() != fields[0]:
            return "checksum_mismatch"
        with ZipFile(io.BytesIO(raw)) as archive:
            if archive.namelist() != [filename[:-4] + ".csv"] or archive.infolist()[0].file_size > 8 * 1024**2:
                return "unexpected_member"
        return raw
    except (BadZipFile, UnicodeError):
        return "corrupt_archive"
    except ValueError as exc:
        return str(exc) if str(exc).startswith("http_") else "invalid_response"


def save(p, payload, remaining):
    folder = location(p)
    if payload is None:
        return 0
    rec = dict(key=p.key, url=source(p), format=FORMAT, end=str(p.end), instrument=identity(p.symbol),
               retrieved=datetime.now(UTC).isoformat(), status="pending")
    folder.mkdir(parents=True, exist_ok=True)
    if isinstance(payload, str):
        rec["status"] = payload
    else:
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            stage = Path(tmp)
            archive = stage / "source.zip"
            archive.write_bytes(payload)
            info = convert(archive, stage, p)
            flags = info["flags"]
            issues = [k for k in (*CANDLE_FLAGS, *FUNDING_FLAGS, "bad_metric", "missing_metric_values")
                      if flags.get(k)]
            if p.dataset == "metrics" and info["first"] != epoch_ms(p.start):
                issues.append("metrics_alignment")
            if p.dataset == "fundingRate" and info["rows"]:
                if (info["first"] - epoch_ms(p.start) > 60_000 or
                        epoch_ms(p.end) - info["last"] > info["last_step"] + 60_000):
                    issues.append("funding_edges")
            files = list(stage.glob("*.parquet"))
            if sum(f.stat().st_size for f in files) + 4096 > remaining:
                raise OverflowError("archive budget")
            rec.update(info, verified=True, source_sha256=sha256(archive),
                       checksum=hashlib.sha256(payload).hexdigest(),
                       parquet_sha256={f.name: sha256(f) for f in files},
                       issues=sorted(set(issues)), status="flagged" if issues else "verified")
            for f in files:
                f.replace(folder / f.name)
    tmp = folder / "receipt.tmp"
    tmp.write_text(json.dumps(rec, sort_keys=True))
    tmp.replace(folder / "receipt.json")
    validated(p)
    return sum(f.stat().st_size for f in folder.iterdir() if f.is_file())


def run(until, kinds, symbols):
    used = sum(f.stat().st_size for d in (ROOT, ROOT.parent / "archives")
               for f in d.rglob("*") if f.is_file())
    with ThreadPoolExecutor(8) as pool:  # bounded network prefetch only, one conversion worker
        for kind in kinds:
            for symbol in symbols:
                tasks = list(plan(symbol, until, kind))
                for i in range(0, len(tasks), 32):
                    batch = tasks[i:i+32]
                    for p, raw in zip(batch, pool.map(fetch_pair, batch), strict=True):
                        if used + 8 * 1024**2 > BUDGET:
                            raise OverflowError("archive budget")
                        used += save(p, raw, BUDGET - used)
                    print(symbol, kind, min(i+32, len(tasks)), "/", len(tasks), used, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--until", type=date.fromisoformat, default=datetime.now(UTC).date())
    parser.add_argument("--kinds", nargs="+", choices=(*TF, "metrics", "fundingRate"),
                        default=["5m", "fundingRate", "1d", "metrics", "15m", "1h", "4h"])
    parser.add_argument("--symbols", nargs="+", choices=SYMBOLS, default=SYMBOLS)
    args = parser.parse_args()
    run(args.until, args.kinds, args.symbols)
