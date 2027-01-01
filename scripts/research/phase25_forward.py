"""Run once each minute. Never reconstruct a missed forward decision."""

import itertools
import json
import math
import sqlite3
import time
import urllib.error
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from insightaxis_api import record_json
import talib
from ma1_barriers import funding
from phase25_data import (
    DAY,
    END,
    INTERVALS,
    MS,
    ROOT,
    START,
    SYMBOLS,
    acquire,
    aggregate,
    capacity,
    fingerprint,
    matches,
    rest,
)
from phase25_replay import (
    D0,
    LEGACY,
    compare,
    decision,
    engine,
    family_for,
    resolve,
    spans,
    specs_for,
)
from safe_context import funding as verify_funding


def now():
    return int(time.time() * 1000)


def atomic(path, data):
    temp = path.with_suffix(".tmp")
    temp.write_bytes(record_json.dumps({"hash": fingerprint(data), "data": data}))
    temp.replace(path)


def checked(path):
    envelope = json.loads(path.read_bytes())
    if fingerprint(envelope["data"]) != envelope["hash"]:
        raise ValueError("Checkpoint integrity")
    return envelope["data"]


def publish(report, stats):
    rows = {}
    recent = json.loads(Path("docs/price-replay-results.json").read_bytes())["trials"]
    early = json.loads(LEGACY.read_bytes())["trials"]
    for trial in [
        *[x for x in recent if x["spec"]["start"] == str(START)],
        *early,
        *report["trials"],
    ]:
        spec, r = trial["spec"], trial["result"]
        s, tf = spec["symbol"], spec["timeframe"]
        counts = r["diagnostic"]
        bars = r.get("longest", 41 * MS // INTERVALS[tf])
        status = "Insufficient evidence" if counts["n"] else "Collecting history"
        progress = stats.get(trial["id"], {})
        rows[s, tf] = dict(
            symbol=s,
            tf=tf,
            pairs=counts["n"],
            fills=counts["acted"],
            bars=bars,
            reason=progress.get("reason")
            or r.get("reason")
            or " · ".join(r.get("reasons", [])),
            status=progress.get("status", status),
            through=str(
                END - DAY
                if "forward" in spec
                else START + 40 * DAY
                if "start" in spec
                else datetime.fromtimestamp(spec["boundaries"][-1] / 1000, UTC).date()
                - DAY
            ),
            **{k: v for k, v in progress.items() if k not in ("status", "reason")},
        )
    if len(rows) != 44:
        raise ValueError("Incomplete matrix")
    atomic(ROOT / "progress.json", {"rows": list(rows.values()), "updated": now()})


def due(spec, clock):
    step = INTERVALS[spec["timeframe"]]
    start = spec["anchor"] + 1002 * step
    bounds = spec["forward"]
    for a, b in itertools.pairwise(bounds):
        first = start + max(0, math.ceil((a - start) / (49 * step))) * 49 * step
        yield from range(first, min(clock + 1, b - 49 * step + 1), 49 * step)


def get_rows(s, tf, lo, hi, receipts):
    step = INTERVALS[tf]
    if s not in SYMBOLS or not D0 <= lo < hi <= now() or lo % step or hi % step:
        raise ValueError("Outside collection window")
    rest.END = datetime.now(UTC).date() + DAY
    # Bound each read to the requested closed bars. Reuse daily responses.
    out = []
    while lo < hi:
        end = min(hi, (lo // MS + 1) * MS) if tf in ("1m", "3m", "5m") else hi
        packet, r = rest.raw(s, "klines", tf, lo, end)
        receipts.append(r["sha256"])
        if not packet:
            raise ValueError("Missing native candles")
        for item in packet:
            t = int(item[0])
            o, h, l, c, v, bv = map(float, (*item[1:6], item[9]))
            if (
                t != lo
                or t >= end
                or int(item[6]) != t + step - 1
                or not (
                    0 < l <= min(o, c) <= max(o, c) <= h
                    and 0 <= bv <= v
                    and np.isfinite([o, h, l, c, v, bv]).all()
                )
            ):
                raise ValueError("Invalid candle")
            out.append((t, o, h, l, c, v, bv))
            lo += step
    return out


def capture(spec, t):
    s, tf = spec["symbol"], spec["timeframe"]
    step = INTERVALS[tf]
    if not t <= now() < t + step:
        raise ValueError("Missed capture")
    receipts = []
    lo = t - 1002 * step
    bars = get_rows(s, tf, lo, t, receipts)
    fine = get_rows(
        s, "5m", t // MS * MS - 3 * MS - 300000, t // 300000 * 300000, receipts
    )
    if tf == "3m":
        parent = get_rows(s, "1m", lo, t, receipts)
        if not matches(list(aggregate(parent, 60000, step)), bars):
            raise ValueError("3m conflict")
    elif tf == "1m":
        split = lo + 501 * step
        check = get_rows(s, "1m", lo, split, receipts) + get_rows(
            s, "1m", split, t, receipts
        )
        if not matches(bars, check):
            raise ValueError("1m conflict")
        rolled = list(aggregate(bars, step, 300000))
        if not matches(rolled, fine[-len(rolled) :]):
            raise ValueError("5m conflict")
    else:
        # Complete days are checked by the daily collector. Check today's partial day too.
        midnight = t // MS * MS
        if t > midnight:
            partial = get_rows(s, "5m", midnight, t, receipts)
            if not matches(
                list(aggregate(partial, 300000, step)),
                bars[-((t - midnight) // step) :],
            ):
                raise ValueError("Conflicting intraday bars")
    higher = {}
    for ref in ("15m", "1h", "4h", "1d"):
        size = INTERVALS[ref]
        stop = t // size * size
        if size > step and size % step == 0 and stop > spec["anchor"]:
            higher[ref] = get_rows(
                s, ref, max(spec["anchor"], stop - 300 * size), stop, receipts
            )
    a = np.asarray(bars)
    atr = float(talib.ATR(a[:, 2], a[:, 3], a[:, 4], timeperiod=14)[-1])
    [(stamp, raw)] = engine(s, tf, a, 18, higher)
    d = decision(s, tf, t, raw, atr, np.asarray(fine))
    at = now()
    if stamp != t or at < t or at >= t + step or not d["sigma"]:
        raise ValueError("Stale decision")
    return dict(
        **d,
        available_at=at,
        first_input_at=min([lo, int(fine[0][0])] + [x[0][0] for x in higher.values()]),
        receipts=receipts,
    )


def settle_record(spec, d):
    s, tf = spec["symbol"], spec["timeframe"]
    t, end = d["decision_at"], d["label_available_at"]
    step = INTERVALS[tf]
    if (
        not D0 <= t <= d["available_at"] < t + step
        or end != t + 49 * step
        or end > now()
    ):
        raise ValueError("Label timing")
    log = []
    bars = get_rows(s, tf, t + step, end, log)
    lo = t // MS * MS
    hi = math.ceil(end / MS) * MS
    if hi > now():
        return None
    raw, r = rest.raw(s, "fundingRate", "none", lo, hi)
    events = verify_funding(raw, s, lo, hi, None)
    ctx = {
        "events": np.array(events).reshape(-1, 3),
        "ranges": [[lo, hi]] if events else [],
    }
    arms = resolve(s, tf, d, np.asarray(bars), funding(ctx, t + step, end))
    return record_json.loads(
        record_json.dumps(
            {"arms": arms, "receipts": log + [r["sha256"]]},
            numpy=True,
        )
    )


def record(db, key, t, kind, data):
    payload = record_json.dumps(data)
    db.execute(
        "INSERT INTO journal VALUES (?,?,?,?,?)",
        (key, t, kind, payload, fingerprint([key, t, kind, data])),
    )
    db.commit()


def journal(db, key):
    records = {}
    for t, kind, payload, h in db.execute(
        "SELECT t,kind,payload,hash FROM journal WHERE id=? ORDER BY t", (key,)
    ):
        value = json.loads(payload)
        if fingerprint([key, t, kind, value]) != h:
            raise ValueError("Journal drift")
        records[t, kind] = value
    return records


def run(report, db, clock, blocked=frozenset()):
    stats = {}
    problems = {}
    db.execute(
        "CREATE TABLE IF NOT EXISTS journal(id TEXT,t INTEGER,kind TEXT,payload BLOB,hash TEXT,PRIMARY KEY(id,t,kind))"
    )
    # Capture before any acquisition of labels. No retroactive decisions.
    for trial in report["trials"]:
        key, spec = trial["id"], trial["spec"]
        step = INTERVALS[spec["timeframe"]]
        if key in blocked:
            continue
        for t in due(spec, clock):
            if t + step <= clock:
                continue
            if now() >= t + step:
                continue
            if not db.execute(
                "SELECT 1 FROM journal WHERE id=? AND t=?", (key, t)
            ).fetchone():
                try:
                    captured = capture(spec, t)
                except (TimeoutError, ConnectionError, urllib.error.URLError) as exc:
                    problems[key] = type(exc).__name__
                    continue
                except ValueError as exc:
                    if str(exc) not in (
                        "Stale decision",
                        "Missed capture",
                        "3m conflict",
                        "5m conflict",
                        "1m conflict",
                        "Conflicting intraday bars",
                        "Missing native candles",
                    ):
                        raise
                    problems[key] = str(exc)
                    continue
                record(db, key, t, "decision", captured)
    for trial in report["trials"]:
        key, spec = trial["id"], trial["spec"]
        step = INTERVALS[spec["timeframe"]]
        if key in blocked:
            stats[key] = {
                "status": "Data unavailable",
                "reason": "Forward session incomplete or quarantined",
            }
            continue
        records = journal(db, key)
        rows = []
        count = missed = 0
        for t in due(spec, clock):
            d = records.get((t, "decision"))
            if d is None:
                missed += int(clock >= t + step)
                continue
            count += 1
            result = records.get((t, "settlement"))
            if not result and clock >= d["label_available_at"]:
                result = settle_record(spec, d)
                if result:
                    record(db, key, t, "settlement", result)
            if result:
                rows.append({"decision_at": t, "arms": result["arms"]})
        stats[key] = {"recorded": count, "settled": len(rows), "missed": missed}
        if (
            clock >= spec["forward"][-1]
            and len(rows) == count
            and (0, "review") not in records
        ):
            record(
                db,
                key,
                0,
                "review",
                {
                    "diagnostic": compare(rows, spec["forward"], 1),
                    "gated": compare(rows, spec["forward"], 2),
                    "missed": missed,
                    "eligible": False,
                },
            )
    publish(report, stats)
    return problems


def collect():
    report = json.loads(Path("docs/phase25.json").read_bytes())
    family = report["family"]
    if family != family_for(
        json.loads(LEGACY.read_bytes())["family"], family["inputs"]
    ) or specs_for(family) != {x["id"]: x["spec"] for x in report["trials"]}:
        raise ValueError("Study identity")
    registry = sqlite3.connect(
        (ROOT / "trials.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    )
    try:
        for trial in report["trials"]:
            req, res = registry.execute(
                "SELECT request,result FROM learning_trials_v1 WHERE id=?",
                (trial["id"],),
            ).fetchone()
            if json.loads(req) != trial["spec"] or json.loads(res) != trial["result"]:
                raise ValueError("Registry drift")
    finally:
        registry.close()
    capacity()
    clock = now()
    today = datetime.fromtimestamp(clock / 1000, UTC).date()
    blocked = set()
    pending = []
    for i in range((today - END).days):
        day = END + i * DAY
        for symbol in SYMBOLS:
            path = ROOT / f"{symbol}-{day}.json"
            meta = checked(path) if path.exists() else None
            if meta is None:
                pending.append((symbol, day, path))
            for trial in report["trials"]:
                spec = trial["spec"]
                if spec["symbol"] == symbol and (
                    meta is None or not list(spans(spec["timeframe"], meta, 1))
                ):
                    blocked.add(trial["id"])
    db = sqlite3.connect(ROOT / "forward.sqlite")
    try:
        run(report, db, clock, blocked)
    finally:
        db.close()
    if pending:
        symbol, day, path = pending[0]
        atomic(path, acquire(symbol, day, day + DAY)[2])


if __name__ == "__main__":
    collect()
