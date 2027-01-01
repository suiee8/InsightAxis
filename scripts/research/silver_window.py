"""Audit disputed silver windows separately from the frozen decision journal."""

import argparse
import json
import time
from pathlib import Path

from phase25_data import INTERVALS, MS, aggregate, matches, rest
from phase25_forward import get_rows, now
from silver_v1 import SYMBOL, reconcile

CACHE = Path("artifacts/silver-review")


def recorded(tf, start, end, receipts):
    # Refuse to reconstruct a missing historical input from a new request.
    step = INTERVALS[tf]
    cursor = start
    while cursor < end:
        stop = min(end, (cursor // MS + 1) * MS)
        path = (
            rest.ROOT
            / "rest"
            / SYMBOL
            / "klines"
            / tf
            / f"{cursor}-{stop}.json.receipt"
        )
        if not path.is_file():
            raise ValueError("Missing original candle receipt")
        cursor = min(cursor + 1000 * step, stop)
    return get_rows(SYMBOL, tf, start, end, receipts)


def compare(minutes, native, size, tape):
    step = size * 60000
    proof = []
    for derived, bar in zip(aggregate(minutes, 60000, step), native, strict=True):
        if matches([derived], [bar]):
            continue
        start = bar[0]
        offset = (start - minutes[0][0]) // 60000
        records, receipt = tape(start, start + step)
        reconcile(minutes[offset : offset + size], bar, records, step)
        proof.append({"start": start, "trades": len(records), "sha256": receipt})
    return proof


def review(tf, end, fetch=False):
    if tf not in ("1m", "3m") or end > now() or end % INTERVALS[tf]:
        raise ValueError("Expected a closed one or three minute decision boundary")
    log = []
    start = end - 1002 * INTERVALS[tf]
    minutes = recorded("1m", start, end, log)
    size = 3 if tf == "3m" else 5
    if size == 3:
        bars = recorded("3m", start, end, log)
    else:
        split = start + 501 * 60000
        replay = recorded("1m", start, split, log) + recorded("1m", split, end, log)
        if not matches(minutes, replay):
            raise ValueError("Minute pagination conflict")
        fine = recorded(
            "5m", end // MS * MS - 3 * MS - 300000, end // 300000 * 300000, log
        )
        bars = fine[-len(list(aggregate(minutes, 60000, 300000))) :]

    def tape(lo, hi):
        path = (
            CACHE / "rest" / SYMBOL / "aggTrades" / "none" / f"{lo}-{hi}.json.receipt"
        )
        if not path.exists():
            if not fetch:
                raise ValueError(
                    "Missing aggregate trades. Use --fetch for public receipts."
                )
            time.sleep(0.45)
        original = rest.ROOT
        try:
            rest.ROOT = CACHE
            rows, receipt = rest.raw(SYMBOL, "aggTrades", "none", lo, hi)
        finally:
            rest.ROOT = original
        return rows, receipt["sha256"]

    evidence = compare(minutes, bars, size, tape)
    return {
        "decisionInterval": tf,
        "end": end,
        "sourceReceipts": log,
        "checked": len(bars),
        "reconciled": len(evidence),
        "evidence": evidence,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("interval", choices=("1m", "3m"))
    parser.add_argument("end", type=int, help="UTC decision boundary in milliseconds")
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    print(json.dumps(review(args.interval, args.end, args.fetch), indent=2))
