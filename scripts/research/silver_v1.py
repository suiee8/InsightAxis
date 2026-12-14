"""XAG-v1. Reconcile the approved forward day without rewriting any source bar."""

import gzip
import json
from pathlib import Path

from blocker_audit import OUT, digest
from oi_v1 import AUDIT, pinned
from phase25_data import (
    END,
    INTERVALS,
    MS,
    ROOT,
    aggregate,
    epoch_ms,
    fingerprint,
    matches,
)
from silver_crosscheck import roll

SYMBOL = "XAGUSDT"
VERSION = "XAG-v1"
SESSION = "1c9034dd3377555523c3dfe2a8a4d30a9cc5ed404a441f0671b38c7075f1206e"
SOURCES = "a749689762b1fe43b0cc60b55f6723e2bf27be32bdab00d70b5e4ea75eaf1c1e"
TAPE = "1a39b7953af2542c56269aa47433d6c3357a69adad5f73a745731f37daf1a4e2"


def require(ok):
    if not ok:
        raise ValueError("Invalid silver reconciliation evidence")


def native():
    # Read existing contiguous inputs only. No network fallback on receipt failure.
    start = epoch_ms(END)
    end = start + MS
    receipts = []

    def read(kind, tf, lo, hi):
        file = ROOT / "rest" / SYMBOL / kind / tf / f"{lo}-{hi}.json.gz"
        r = json.loads(file.with_suffix(".receipt").read_bytes())
        raw = gzip.decompress(file.read_bytes())
        require(r["status"] == 200 and digest(raw) == r["sha256"])
        receipts.append((r["url"], r["sha256"]))
        return json.loads(raw)

    def bars(tf, lo=start, hi=end):
        packets = read("klines", tf, lo, hi)
        if tf == "1m" and hi - lo == MS:
            packets += read("klines", tf, lo + 60000000, hi)
        step = INTERVALS[tf]
        require(len(packets) == (hi - lo) // step)
        out = []
        for i, r in enumerate(packets):
            t = lo + step * i
            require(r[0] == t and r[6] == t + step - 1)
            out.append((t, *map(float, (*r[1:6], r[9]))))
        return out

    result = {tf: bars(tf) for tf in INTERVALS}
    mid = start + MS // 2
    require(matches(result["1m"], bars("1m", start, mid) + bars("1m", mid, end)))
    read("fundingRate", "none", start, end)
    read("openInterestHist", "5m", start, end)
    require(fingerprint(sorted(receipts)) == SOURCES)
    return result


def reconcile(children, bar, records, step):
    start = bar[0]
    require([x[0] for x in children] == list(range(start, start + step, 60000)))
    require(all(0 <= x[6] <= x[5] for x in children))
    active = [x for x in children if x[5] > 0]
    require(0 < len(active) < len(children))
    rebuilt = (
        start,
        active[0][1],
        max(x[2] for x in active),
        min(x[3] for x in active),
        active[-1][4],
        sum(x[5] for x in children),
        sum(x[6] for x in children),
    )
    require(matches([rebuilt], [bar]) and matches([roll(records, start, step)], [bar]))
    # The trade stream must also agree at minute resolution, including zero volume.
    for child in children:
        tape = [r for r in records if child[0] <= r["T"] < child[0] + 60000]
        if child[5] == 0:
            require(not tape)
        else:
            require(matches([roll(tape, child[0], 60000)], [child]))


def verify(meta):
    require(fingerprint(meta) == SESSION)
    audit = json.loads(pinned(Path("docs/blocker-audit.json"), AUDIT))
    tape = json.loads(pinned(Path("docs/silver-crosscheck.json"), TAPE))
    require(tape["parent"] == AUDIT)
    rows = native()
    verified = []
    expected = {(r["tf"], r["t"]): r for r in tape["results"]}
    for tf in ("3m", "5m"):
        step = INTERVALS[tf]
        size = step // 60000
        rolled = aggregate(rows["1m"], 60000, step)
        for i, (a, b) in enumerate(zip(rolled, rows[tf], strict=True)):
            if matches([a], [b]):
                continue
            t = b[0]
            proof = expected.pop((tf, t))
            records = json.loads(
                pinned(OUT / f"XAGUSDT-agg-{tf}-{t}.json", proof["sha256"])
            )
            require(len(records) == proof["n"] and proof["native_match"])
            reconcile(rows["1m"][i * size : (i + 1) * size], b, records, step)
            verified.append((tf, t))
    require(not expected and len(verified) == 27)
    require(
        set(verified)
        == {
            (tf, c["t"])
            for tf, x in audit["silver"]["differences"].items()
            for c in x["conflicts"]
        }
    )
    return {
        "version": VERSION,
        "day": str(END),
        "session": SESSION,
        "sources": SOURCES,
        "tape": TAPE,
        "n": len(verified),
    }


def session(symbol, day, meta):
    if (symbol, day) != (SYMBOL, END) or meta is None:
        return meta, None
    try:
        evidence = verify(meta)
    except (
        ValueError,
        OSError,
        EOFError,
        KeyError,
        TypeError,
        IndexError,
        OverflowError,
    ):
        # A corrupt or replaced input must not masquerade as a clean day.
        return None, {"version": VERSION, "error": "Unverified silver session"}
    gaps = dict(meta["gaps"])
    for tf in ("3m", "5m", "1m"):
        gaps[tf] = []
    return {**meta, "gaps": gaps}, evidence
