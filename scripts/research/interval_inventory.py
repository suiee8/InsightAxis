"""Receipt-checked interval recovery. Never open a mixed-era partition or concatenate across gaps."""

import json
from dataclasses import replace
from datetime import date

import ma1_rest
from ma1_data import first
from ma1_inventory import prices
from perp_archive import (
    DENY,
    SYMBOLS,
    Partition,
    allow,
    epoch_ms,
    fetch_pair,
    month_after,
    save,
    validated,
)
from perp_coverage import fingerprint, read, reconcile
from quant_archive import INTERVALS
from safe_context import END, MS, OUT, STEP, STOP, funding

ROOT = OUT / "interval-recovery"
HIGH = ("1h", "4h", "1d")
EARLY = date(2019, 9, 1)


def check(p):
    allow(p)
    if not (
        first(p.symbol) <= p.start < p.end <= DENY[0] or END <= p.start < p.end <= STOP
    ):
        raise ValueError("outside recovery calendar")


def recent(symbol, tf, log):
    p = Partition(symbol, "um", "klines", tf, END, STOP)
    check(p)
    item = fetch_pair(p)
    if item is not None:
        save(p, item, 8 * 1024**2)
    receipt = validated(p)
    log.append([p.key, receipt["status"], fingerprint(receipt)])
    if receipt["status"] == "verified":
        return read(p, receipt)
    if receipt["status"] != "http_404":
        return []
    root, end = ma1_rest.ROOT, ma1_rest.END
    try:
        ma1_rest.ROOT, ma1_rest.END = ROOT, STOP
        rows, checks = ma1_rest.candles(p)
    finally:
        ma1_rest.ROOT, ma1_rest.END = root, end
    log.append([p.key, "REST", fingerprint(checks)])
    if len(rows) != MS // INTERVALS[tf] or rows[0][0] != epoch_ms(END):
        return []
    return rows


def stage(symbol):
    log = []
    fine = recent(symbol, "5m", log)
    counts = {}
    for tf in HIGH:
        native = recent(symbol, tf, log)
        counts[tf] = (
            len(native) if fine and native and reconcile(fine, native, tf) else 0
        )
    return {"bars": counts, "receipts": log}


def history(symbol):
    if symbol not in SYMBOLS[:2]:
        raise ValueError("no eligible early metal contract")
    log = []
    months = []
    events = []
    ranges = []
    start = EARLY
    while start < DENY[0]:
        end = month_after(start)
        p = Partition(symbol, "um", "klines", "5m", start, end)
        check(p)
        fine = prices(p, log)
        verified = []
        for tf in HIGH:
            native = replace(p, interval=tf)
            check(native)
            bars = prices(native, log)
            if fine and bars and reconcile(fine, bars, tf):
                verified.append(tf)
        months.append(
            {
                "start": str(start),
                "end": str(end),
                "verified": verified,
                "fine": len(fine),
                "from": int(fine[0][0]) if fine else None,
            }
        )
        fp = Partition(symbol, "um", "fundingRate", "none", start, end)
        check(fp)
        receipt = validated(fp)
        log.append([fp.key, receipt["status"], fingerprint(receipt)])
        if receipt["status"] == "verified":
            native = read(fp, receipt).select("ts", "rate").rows()
            lo, hi = epoch_ms(start), epoch_ms(end)
            payload, r = ma1_rest.raw(symbol, "fundingRate", "none", lo, hi)
            log.append([r["url"], r["status"], r["sha256"]])
            chunk = funding(payload, symbol, lo, hi, native)
            if chunk:
                events.extend(chunk)
                ranges.append([lo, hi])
        start = end
    return {"months": months, "receipts": log, "events": events, "ranges": ranges}


def runs(doc, tf):
    # Each consumed higher series must pass its own independent native check.
    required = set(HIGH[HIGH.index(tf) :])
    chunks = []
    for month in doc["months"]:
        if not required.issubset(month["verified"]):
            continue
        lo, hi = month["from"], epoch_ms(date.fromisoformat(month["end"]))
        if not lo or hi - lo != month["fine"] * STEP:
            raise ValueError("partial grid")
        if chunks and chunks[-1][1] == lo:
            chunks[-1][1] = hi
        else:
            chunks.append([lo, hi])
    return chunks


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    for s in SYMBOLS:
        dest = ROOT / (s + "-recent.json")
        doc = stage(s)
        dest.write_text(json.dumps(doc, sort_keys=True))
        print(s, doc["bars"], flush=True)
    for s in SYMBOLS[:2]:
        doc = history(s)
        (ROOT / (s + "-early.json")).write_text(json.dumps(doc, sort_keys=True))
        for tf in HIGH:
            print(s, tf, [(hi - lo) // MS for lo, hi in runs(doc, tf)], flush=True)


if __name__ == "__main__":
    main()
