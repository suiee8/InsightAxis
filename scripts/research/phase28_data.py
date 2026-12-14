"""Bounded Binance USD-M inputs for descriptive updates. Frozen receipts are read-only."""

import gzip
import json
import math
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.request import urlopen

from insightaxis_api.ledger.automation import (
    MINUTES,
    SYMBOLS,
    atomic,
    encode,
    now,
    put,
    read,
    sha,
)

BASE = Path("data/quant-research")
ROOT = BASE / "phase28"
OLD = BASE / "phase25"
DAY = timedelta(days=1)
MS = 86400000
START = date(2026, 12, 12)
HOST = "https://fapi.binance.com/"
ARCHIVE = "https://data.binance.vision/data/futures/um/daily/"
TF_ORDER = ("1m", "5m", "3m", "30m", "2h", "6h", "12h", "15m", "1h", "4h", "1d")


def epoch(day):
    return (day - date(1970, 1, 1)).days * MS


def guard(s, day):
    if s not in SYMBOLS or not START <= day < datetime.now(UTC).date():
        raise ValueError("Invalid symbol or unclosed day")


def fetch(url, limit=4 * 1024**2):
    if not url.startswith((HOST, ARCHIVE)):
        raise ValueError("Unknown origin")
    with urlopen(url, timeout=10) as r:
        if r.geturl() != url:
            raise ValueError("Unexpected redirect")
        raw = r.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("Oversized response")
        return raw


def request(s, kind, tf, lo, hi, log, old=False):
    if s not in SYMBOLS or not epoch(START) <= lo < hi <= now() or hi - lo > MS:
        raise ValueError("Invalid REST window")
    if kind not in (
        "klines",
        "fundingRate",
        "openInterestHist",
        "markPriceKlines",
        "indexPriceKlines",
    ):
        raise ValueError("Unknown series")
    is_oi = kind == "openInterestHist"
    prefix = "futures/data/" if is_oi else "fapi/v1/"
    param = "pair" if kind == "indexPriceKlines" else "symbol"
    interval = (
        "&period=5m" if is_oi else "" if kind == "fundingRate" else "&interval=" + tf
    )
    url = f"{HOST}{prefix}{kind}?{param}={s}{interval}&limit={500 if is_oi else 1000}&startTime={lo}&endTime={hi - 1}"
    cache = OLD / "rest" / s / kind / tf / f"{lo}-{hi}.json.gz"
    if old:
        r = json.loads(cache.with_suffix(".receipt").read_bytes())
        raw = gzip.decompress(cache.read_bytes())
        if r["url"] != url or sha(raw) != r["sha256"]:
            raise ValueError("Changed registered input")
        log.append((url, r["sha256"]))
        if r["status"] != 200:
            return []
    else:
        raw = fetch(url)
        log.append((url, sha(raw)))
    return json.loads(raw)


def candles(rows, lo, hi, tf):
    step = MINUTES[tf] * 60000
    if len(rows) * step != hi - lo:
        raise ValueError("Missing candles")
    result = []
    for i, r in enumerate(rows):
        t = lo + i * step
        o, h, l, c, v, b = map(float, (*r[1:6], r[9]))
        if not (
            r[0] == t
            and r[6] == t + step - 1
            and 0 < l <= min(o, c) <= max(o, c) <= h
            and 0 <= b <= v
            and all(map(math.isfinite, (h, v)))
        ):
            raise ValueError("Invalid candles")
        result.append([t, o, h, l, c, v, b])
    return result


def aggregate(rows, n):
    out = []
    for i in range(0, len(rows), n):
        w = rows[i : i + n]
        if len(w) != n:
            raise ValueError("Incomplete parent")
        out.append(
            [
                w[0][0],
                w[0][1],
                max(r[2] for r in w),
                min(r[3] for r in w),
                w[-1][4],
                sum(r[5] for r in w),
                sum(r[6] for r in w),
            ]
        )
    return out


def matches(a, b):
    return len(a) == len(b) and all(
        x[:5] == y[:5]
        and all(math.isclose(x[i], y[i], rel_tol=1e-10, abs_tol=1e-8) for i in (5, 6))
        for x, y in zip(a, b, strict=True)
    )


def inputs(s, day):
    guard(s, day)
    lo = epoch(day)
    hi = lo + MS
    log = []
    old = day > START
    gaps = set()
    if old:
        from phase25_forward import checked
        from silver_v1 import session

        original = checked(OLD / f"{s}-{day}.json")
        meta, proof = session(s, day, original)
        if not meta:
            raise ValueError("Quarantined session")
        gaps = {tf for tf, v in meta["gaps"].items() if v}
    else:
        proof = None
        raw = Path("docs/phase25.json").read_bytes()
        if (
            sha(raw)
            != "962f8f0027ed3449a8cc75beec6e37f288bd8cb2edf62f36c19348fd41256079"
        ):
            raise ValueError("Historical exclusions changed")
        gaps = {
            tf
            for tf, days in json.loads(raw)["family"]["inputs"][s]["gaps"].items()
            if 41 in days
        }

    def get(tf):
        packet = request(s, "klines", tf, lo, hi, log, old)
        if tf == "1m":
            packet += request(s, "klines", tf, lo + 60000000, hi, log, old)
        return candles(packet, lo, hi, tf)

    bars = {tf: get(tf) for tf in TF_ORDER}
    if old:
        log.extend(log[:2])
    mid = lo + MS // 2
    check = request(s, "klines", "1m", lo, mid, log, old) + request(
        s, "klines", "1m", mid, hi, log, old
    )
    if not matches(candles(check, lo, hi, "1m"), bars["1m"]):
        raise ValueError("Minute pagination mismatch")
    for tf in MINUTES:
        if tf == "1m":
            continue
        parent = "1m" if tf in ("3m", "5m") else "5m"
        if not matches(
            aggregate(bars[parent], MINUTES[tf] // MINUTES[parent]), bars[tf]
        ) and not (proof and tf in ("3m", "5m")):
            gaps.add(tf)
    if "5m" in gaps:
        gaps = set(MINUTES)
    funding = request(s, "fundingRate", "none", lo, hi, log, old)
    oi = request(s, "openInterestHist", "5m", lo, hi, log, old)
    if old:
        from perp_coverage import fingerprint

        if fingerprint(log) != original["receipts"]:
            raise ValueError("Session receipt mismatch")
    events = valid_funding(s, lo, funding)
    interest = valid_oi(s, lo, oi)
    return {
        "symbol": s,
        "day": str(day),
        "bars": bars,
        "gaps": sorted(gaps),
        "events": events,
        "oi": interest,
        "sources": log,
        "proof": proof,
        "observed": now(),
    }


def valid_oi(s, lo, rows):
    if len(rows) != 288 or any(
        r["symbol"] != s or r["timestamp"] != lo + i * 300000
        for i, r in enumerate(rows)
    ):
        return []
    values = [float(r["sumOpenInterest"]) for r in rows]
    return values if all(math.isfinite(x) and x >= 0 for x in values) else []


def valid_funding(s, lo, rows):
    interval = MS // (6 if s.startswith("XA") else 3)
    if len(rows) != MS // interval:
        return []
    events = []
    for i, r in enumerate(rows):
        t, rate, mark = (
            r["fundingTime"],
            float(r["fundingRate"]),
            float(r.get("markPrice") or 0),
        )
        if (
            r["symbol"] != s
            or not 0 <= t - lo - i * interval <= 60000
            or not (math.isfinite(rate) and 0 < mark < math.inf)
        ):
            return []
        events.append([t, rate, mark])
    return events


def save_day(doc):
    folder = ROOT / "daily" / doc["symbol"]
    payload = encode(doc)
    key = sha(payload)
    path = folder / (doc["day"] + ".json.gz")
    if path.with_suffix(".receipt").exists():
        raise ValueError("Immutable checkpoint exists")
    atomic(path, gzip.compress(payload, mtime=0))
    put(
        path.with_suffix(".receipt"),
        {"sha": key, "day": doc["day"], "symbol": doc["symbol"]},
    )


def load_day(s, day):
    guard(s, day)
    path = ROOT / "daily" / s / f"{day}.json.gz"
    receipt = read(path.with_suffix(".receipt"))
    if not receipt:
        return None
    raw = gzip.decompress(path.read_bytes())
    if sha(raw) != receipt["sha"]:
        raise ValueError("Corrupt historical input")
    doc = json.loads(raw)
    if doc["day"] != str(day) or doc["symbol"] != s:
        raise ValueError("Wrong input identity")
    return doc
