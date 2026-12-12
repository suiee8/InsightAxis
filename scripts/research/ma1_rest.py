"""Bounded USD-M REST fallbacks. Immutable raw responses have local receipt hashes."""

import gzip
import hashlib
import json
import time
from datetime import datetime, UTC, date, timedelta
from urllib.error import HTTPError
from urllib.parse import urlencode

from ma1_data import ROOT, END, TF, SYMBOLS, EXTRA, parts, owner, epoch_ms, first, DAY
from calibration_data import get
from quant_archive import INTERVALS
import numpy as np


def raw(symbol, kind, tf, start, end):
    if symbol not in SYMBOLS or not epoch_ms(first(symbol)) <= start < end <= epoch_ms(
        END
    ):
        raise ValueError("development bounds")
    folder = ROOT / "rest" / symbol / kind / tf
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f"{start}-{end}.json.gz"
    receipt = dest.with_suffix(".receipt")
    query = {"pair" if kind == "indexPriceKlines" else "symbol": symbol}
    if kind == "openInterestHist":
        query.update(period="5m", limit=500)
        path = "futures/data/"
    else:
        if kind != "fundingRate":
            query.update(interval=tf)
        path = "fapi/v1/"
        query.update(limit=1000)
    query.update(startTime=start, endTime=end - 1)
    url = "https://fapi.binance.com/" + path + kind + "?" + urlencode(query)
    if receipt.exists():
        r = json.loads(receipt.read_text())
        if r["url"] != url:
            raise ValueError("scope")
        payload = gzip.decompress(dest.read_bytes())
        if hashlib.sha256(payload).hexdigest() != r["sha256"]:
            raise ValueError("REST integrity")
    else:
        try:
            payload = get(url)
            status = 200
        except HTTPError as e:
            if e.code in (418, 429):
                raise
            payload = e.read()
            status = e.code
        r = dict(
            url=url,
            status=status,
            sha256=hashlib.sha256(payload).hexdigest(),
            received=datetime.now(UTC).isoformat(),
        )
        dest.write_bytes(gzip.compress(payload))
        receipt.write_text(json.dumps(r, sort_keys=True))
        time.sleep(0.12)
    return (json.loads(payload) if r["status"] == 200 else []), r


def candles(p):
    start, end = epoch_ms(p.start), epoch_ms(p.end)
    step = INTERVALS[p.interval]
    rows = []
    receipts = []
    while start < end:
        packet, r = raw(p.symbol, p.dataset, p.interval, start, end)
        receipts.append(r)
        if not packet:
            break
        for row in packet:
            t = int(row[0])
            if not start <= t < end or t % step or int(row[6]) != t + step - 1:
                raise ValueError("REST alignment")
            o, h, l, c, v, bv = map(float, (*row[1:6], row[9]))
            if not (
                0 < l <= min(o, c) <= max(o, c) <= h
                and 0 <= bv <= v
                and np.isfinite([o, h, l, c, v, bv]).all()
            ):
                raise ValueError("REST candle")
            rows.append((t, o, h, l, c, v, bv))
        start = rows[-1][0] + step
        if len(packet) < 1000:
            break
    if rows and not np.array_equal(
        np.arange(rows[0][0], end, step), np.array(rows)[:, 0]
    ):
        rows = []
    return rows, receipts


def funding(symbol):
    for p in parts(symbol, "fundingRate"):
        raw(symbol, "fundingRate", "none", epoch_ms(p.start), epoch_ms(p.end))
    raw(symbol, "fundingRate", "none", epoch_ms(date(2026, 12, 1)), epoch_ms(END))


def run():
    for symbol in SYMBOLS:
        for kind in TF + EXTRA:
            for p in parts(symbol, kind):
                if owner(p).validated(p)["status"] == "http_404" or (
                    symbol == "XAGUSDT" and p.start == first(symbol)
                ):
                    candles(p)
        print("price fallback", symbol, flush=True)
    for s in SYMBOLS:
        funding(s)
        for d in [first(s)] + [END - i * DAY for i in range(1, 31)]:
            raw(s, "openInterestHist", "5m", epoch_ms(d), epoch_ms(d + DAY))
        print("context fallback", s, flush=True)


if __name__ == "__main__":
    run()
