"""Frozen decisions and counterfactual paths in the local quant SQLite ledger."""

import asyncio
import logging
import time
from collections import defaultdict
from itertools import groupby

import numpy as np

from insightaxis_api import record_json

from ..feed_integrity import valid_ohlcv
from ..provenance import json_sha256
from ..store import Bars
from ..timeframes import Timeframe
from .adaptive_model import BASE, SYMBOLS, compare, decide, folds, train
from .feedback import review_path
from .learning_calibration import DAY_MS
from .resolve import Resolution
from .shadow_policy import ADMISSION_MS, observe

log = logging.getLogger(__name__)
SCHEMA = """
CREATE TABLE IF NOT EXISTS adaptive_log(
 id TEXT PRIMARY KEY, scope TEXT, stream TEXT, symbol TEXT, tf TEXT, start INTEGER, end INTEGER,
 retry INTEGER, body BLOB, result BLOB, settled INTEGER);
CREATE INDEX IF NOT EXISTS adaptive_history ON adaptive_log(scope,symbol,start) WHERE result IS NOT NULL;
CREATE INDEX IF NOT EXISTS adaptive_due ON adaptive_log(retry) WHERE settled IS NULL;
CREATE TABLE IF NOT EXISTS adaptive_state(scope TEXT PRIMARY KEY, body BLOB);
CREATE TABLE IF NOT EXISTS adaptive_models(id TEXT PRIMARY KEY, scope TEXT, created INTEGER, body BLOB);
CREATE TABLE IF NOT EXISTS adaptive_events(at INTEGER, scope TEXT, action TEXT, body BLOB);
CREATE TABLE IF NOT EXISTS adaptive_settings(key TEXT PRIMARY KEY,value INTEGER);
"""
CASH = {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0}
VERSION = 1


def state(db, scope):
    row = db.execute("SELECT body FROM adaptive_state WHERE scope=?", (scope,)).fetchone()
    return (
        record_json.loads(row[0])
        if row
        else {
            "samples": 0,
            "overdue": 0,
            "folds": [0, 0, 0],
            "active": BASE,
            "previous": BASE,
            "candidate": BASE,
            "trained": 0,
            "week": -1,
            "since": 0,
        }
    )


def save(db, scope, s):
    db.execute("INSERT OR REPLACE INTO adaptive_state VALUES(?,?)", (scope, record_json.dumps(s)))


def event(db, scope, action, body):
    db.execute(
        "INSERT INTO adaptive_events VALUES(?,?,?,?)",
        (int(time.time() * 1000), scope, action, record_json.dumps(body)),
    )


def disabled(db):
    return bool(db.execute("SELECT 1 FROM adaptive_settings WHERE key='paused' AND value=1").fetchone())


def control(studies, action):
    with studies.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if action in ("pause", "resume", "restore"):
            db.execute(
                "INSERT OR REPLACE INTO adaptive_settings VALUES('paused',?)", (int(action != "resume"),)
            )
        if action in ("restore", "rollback"):
            for scope, blob in db.execute("SELECT * FROM adaptive_state").fetchall():
                s = record_json.loads(blob)
                s.pop("queued", None)
                s.update(
                    active=BASE if action == "restore" else s["previous"],
                    candidate=BASE,
                    previous=BASE,
                    since=int(time.time() * 1000),
                )
                save(db, scope, s)
        event(db, "all", action, {})


def alternatives(d):
    a = d["champion"]
    e = a["entry"]
    sign = 1 if a["side"] == "long" else -1
    risk = abs(a["stop"] - e)
    plans = {"original": a}
    inv = a.get("invalidation")
    if min(2 * e - a["target1"], 2 * e - a["stop"]) > 0:
        plans["opposite"] = a | {
            "side": "short" if sign > 0 else "long",
            "target1": 2 * e - a["target1"],
            "stop": 2 * e - a["stop"],
            "invalidation": 2 * e - inv if inv else None,
        }
    atr = d["context"].get("atr")
    if not atr or atr <= 0:
        return plans

    def add(key, p):
        entry = p["entry"]
        distance = (entry - p["stop"]) * sign
        room = (p["target1"] - entry) * sign
        if (
            p["side"] != a["side"]
            or p["invalidation"] != inv
            or min(entry, p["stop"], p["target1"]) <= 0
            or not 0.5 * atr <= distance <= min(5 * atr, risk)
            or room < distance
            or (entry + p["target1"]) * 0.0012 > room * 0.25
            or (inv and (entry - inv) * sign <= 0)
            or (entry - e) * sign > 0
            or abs(entry - e) > 0.25 * atr + 1e-9
        ):
            return
        p = p | {"rr1": room / distance}
        if p not in plans.values():
            plans[key] = p

    for i, p in enumerate(d["candidates"]):
        add(f"structural {i + 1}", p)
    add("ATR stop", a | {"stop": e - sign * 1.5 * atr})
    add("near target", a | {"target1": e + sign * risk})
    edge = d["context"].get("entry_edge")
    if edge:
        add("pullback", a | {"entry": edge})
    fib = d["context"].get("fib")
    if fib:
        add("Fibonacci", a | {"target1": fib})
    return plans


def model(db, scope, key):
    if key == BASE:
        return None
    row = db.execute("SELECT body FROM adaptive_models WHERE id=? AND scope=?", (key, scope)).fetchone()
    m = record_json.loads(row[0]) if row else {}
    if json_sha256(m) != key or m.get("version") != VERSION or m.get("scope") != scope:
        raise ValueError("invalid artifact")
    return m


def loss_context(similar):
    """Count resolved reference outcomes, including winners in the denominator."""
    arms = [r["original"] for r in similar]
    losses = [a for a in arms if a["net_r"] < 0]
    return {
        "n": len(arms),
        "cost_losses": sum(a.get("gross_r", -1) >= 0 for a in losses),
        "recovered_stops": sum(bool(a.get("recovered")) for a in losses if a["exit"] == "sl"),
        "expired_losses": sum(a["exit"] == "expired" for a in losses),
    }


def comparable_outcomes(db, scope, symbol, data, cutoff, span):
    """Walk backwards by whole horizons so bursts cannot crowd out older history."""
    before = cutoff
    similar = []
    while len(similar) < 60:
        # Use the indexed start to jump past every overlapping capture. Match the
        # setup before reserving a slot, without selecting on profit or loss.
        rows = db.execute(
            """SELECT * FROM adaptive_log WHERE scope=? AND symbol=? AND result IS NOT NULL
            AND settled<=? AND end<=? AND start<=?
            ORDER BY start DESC, (stream='paper') DESC, id""",
            (scope, symbol, cutoff, before, before - 48 * span),
        )
        for row in rows:
            if row["end"] > before:
                continue
            prior = unpack(row)
            d = prior["data"]
            if (
                d["trend"] != data["trend"]
                or d["champion"]["side"] != data["champion"]["side"]
                or d["context"].get("setup") != data["context"].get("setup")
            ):
                continue
            before = row["start"]
            if comparable(prior):
                similar.append(prior["results"])
            break
        else:
            return similar
    return similar


def record(db, engine, tf, symbol, data, now, stream="paper", original=None):
    scope = f"{engine}/{tf}"
    key = json_sha256([scope, symbol, data["as_of"], stream])
    # Snapshot comparable history at capture. Backfills must not see later labels.
    previous = db.execute("SELECT body FROM adaptive_log WHERE id=?", (key,)).fetchone()
    if previous:
        if not data["champion"]:
            return {"action": "no trade", "choice": "skip"}
        old = record_json.loads(previous[0])
        if disabled(db) or state(db, scope)["active"] != old["active"]["version"]:
            return {"action": "paused", "choice": "original"}
        try:
            model(db, scope, old["active"]["version"])
        except (ValueError, TypeError):
            s = state(db, scope)
            event(db, scope, "disabled corrupt model", {"id": s["active"]})
            s["active"] = BASE
            save(db, scope, s)
            return {"action": "unvalidated", "choice": "original"}
        if data["champion"] != old["data"]["champion"]:
            return {
                "action": "rejected",
                "choice": "skip",
                "reason": "Different analysis already recorded for this candle",
            }
        return old["active"]
    data = data | {"symbol": symbol}
    span = Timeframe(tf).ms
    start = (now // span + 1) * span
    end = start + 48 * span
    s = state(db, scope)
    plans = alternatives(data) if data["champion"] else {}
    entry = {"data": data, "plans": plans, "captured": now, "original": original}
    paused = disabled(db)
    similar = []
    if plans and stream != "history":
        cutoff = min(now, data["as_of"] + span)
        similar = comparable_outcomes(db, scope, symbol, data, cutoff, span)
    data["similar"] = len(similar)
    data["loss_context"] = loss_context(similar)
    if similar:
        data["prior_loss"] = sum(x["original"]["net_r"] < 0 for x in similar) / len(similar)
        opposite = [
            x["opposite"]
            for x in similar
            if "opposite" in x
            and x["opposite"]["acted"]
            and not x["opposite"].get("ambiguous")
            and x["opposite"]["funding_r"] is not None
        ]
        if len(opposite) >= 30:
            data["opposite_success"] = sum(x["net_r"] > 0 for x in opposite) / len(opposite)
    for role in ("active", "candidate", "previous"):
        mid = BASE if paused or stream == "history" else s[role]
        try:
            m = model(db, scope, mid)
            if data.get("volatility") is None:
                mid, m = BASE, None
            decision = decide(data, plans, m) if plans else {"action": "no trade", "choice": "skip"}
        except (ValueError, TypeError, IndexError, KeyError, OverflowError):
            event(db, scope, "disabled corrupt model", {"id": mid})
            s[role] = mid = BASE
            save(db, scope, s)
            decision = decide(data, plans, None)
        if paused:
            decision["action"] = "paused"
        if role == "active":
            decision.update(
                similar=len(similar),
                originalConfidence=round(100 * data["confidence"]),
                historicalLoss=data.get("prior_loss"),
            )
            if decision["action"] == "rejected":
                decision["reason"] = (
                    f"Original loss estimate exceeds {m.get('reject', 0.3):.0%}."
                    if decision["originalLoss"] > m.get("reject", 0.3)
                    else "No plan passed the risk, cost and expected return checks."
                )
        chosen = decision["choice"]
        entry[role] = decision | {"version": mid, "plan": plans.get(chosen), "id": key}
    db.execute(
        "INSERT INTO adaptive_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (
            key,
            scope,
            stream,
            symbol,
            tf,
            start,
            end,
            end + 15000,
            record_json.dumps(entry),
            None,
            None if plans else now,
        ),
    )
    return entry["active"]


def apply_live(studies, v, capture, now):
    from .quant_routes import Capture
    from .quant_studies import INTERVALS
    from .service import plan_fields

    tf = v["timeframe"]
    if (
        tf not in INTERVALS
        or v["symbol"] not in SYMBOLS
        or v["venue"] != "binance"
        or not v.get("engineFingerprint")
    ):
        return {}
    d = Capture.model_validate(capture).model_dump()
    plan = plan_fields(v)
    if (
        d["packet_hash"] != v["packetHash"]
        or d["as_of"] != v["asOf"]
        or d["champion"] != plan
        or (plan and (v["bias"] != plan["side"] or (plan["side"] == "short" and ":" not in v["symbol"])))
    ):
        return {}
    if not d["inputs_hashes"] or not d["as_of"] + Timeframe(tf).ms <= now < d["as_of"] + 2 * Timeframe(tf).ms:
        return {}
    with studies.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        a = record(db, v["engineFingerprint"], tf, v["symbol"], d, now, "live", v)
    patch = {"adaptive": a}
    if plan and a["action"] in ("adjusted", "rejected", "accepted"):
        score = min(v["confidenceScore"], round(100 * (1 - a.get("loss", 1))))
        patch.update(
            confidenceScore=score,
            confidence="low" if score < 50 or v.get("confidence") == "low" else "medium",
            biasLabel=plan["side"].title(),
            planWinProbability=a.get("target"),
            probabilityModelVersion=a.get("version"),
            probabilityHorizonBars=48,
            probabilityReason="Forward-tested adaptive target estimate",
            replayStats={"available": False, "reason": "Adaptive policy"},
        )
        if a["choice"] == "skip":
            patch.update(
                plan=None,
                bias="no_trade",
                biasLabel="No Trade",
                confidence="low",
                overlay=[],
                planWinProbability=None,
            )
        elif a["action"] == "adjusted":
            p = a["plan"]
            patch.update(
                plan=v["plan"]
                | {
                    "entry": p["entry"],
                    "entryZone": [p["entry"], p["entry"]],
                    "stop": p["stop"],
                    "targets": [p["target1"]],
                    "rr": [p["rr1"]],
                    "basis": ["Adaptive " + a["choice"]],
                },
                overlay=[],
            )
    return patch


def evaluate(row, bars, funding):
    tf = Timeframe(row["tf"])
    results = {"skip": CASH}
    for name, p in row["plans"].items():
        path = bars
        fixed = None
        if name == "pullback":
            idx = np.flatnonzero(bars.l <= p["entry"] if p["side"] == "long" else bars.h >= p["entry"])
            if not len(idx):
                results[name] = CASH | {"reason": "unfilled"}
                continue
            i = int(idx[0])
            fixed = p["entry"]
            # No intrabar ordering: never credit a target hit before the limit could fill.
            path = Bars(*(x[i:].copy() for x in (bars.ts, bars.o, bars.h, bars.l, bars.c, bars.v)))
            if p["side"] == "long":
                path.h[0] = max(fixed, path.c[0])
            else:
                path.l[0] = min(fixed, path.c[0])
        start = int(path.ts[0])
        arm = observe(p, path, start, funding=funding, timeframe=tf, fixed_entry=fixed)
        if arm is None:
            return None
        if arm["acted"]:
            res = Resolution(
                arm["exit"],
                arm["exit_price"],
                arm["exit_at"] - tf.ms,
                arm["gross_r"],
                arm["ambiguous"],
                arm["bars_held"],
            )
            if arm["exit"] == "sl":
                later = path.h[arm["bars_held"] :] if p["side"] == "long" else path.l[arm["bars_held"] :]
                arm["recovered"] = bool(
                    np.any(later >= p["target1"] if p["side"] == "long" else later <= p["target1"])
                )
            review = review_path(p | {"entry": arm["entry"]}, path, res)
            arm.update(mfe_r=review["mfe_r"], mae_r=review["mae_r"], reason=review["review_reason"])
        results[name] = arm
    return results


def unpack(row):
    body = record_json.loads(row["body"])
    if body.get("original"):
        body["original"] = {"plan": body["original"].get("plan")}
    return (
        {k: row[k] for k in ("id", "scope", "stream", "symbol", "tf", "start", "end", "settled")}
        | body
        | {"results": record_json.loads(row["result"]) if row["result"] else None}
    )


async def settle(studies, history, now):
    with studies.connect() as db:
        due = [
            unpack(r)
            for r in db.execute(
                "SELECT * FROM adaptive_log WHERE settled IS NULL AND retry<=? ORDER BY retry LIMIT 8", (now,)
            )
        ]
    for r in due:
        results = None
        try:
            tf = Timeframe(r["tf"])
            hist = await history.get(
                "binance", r["symbol"], tf, limit=48, since=r["start"], end=r["end"] - tf.ms
            )
            if (
                not hist.stale
                and valid_ohlcv(hist.bars)
                and np.array_equal(hist.bars.ts, np.arange(r["start"], r["end"], tf.ms))
            ):
                funding = (
                    await history.providers["binance"].paper_funding(r["symbol"], r["start"], r["end"])
                    if ":" in r["symbol"]
                    else []
                )
                if funding is not None:
                    results = evaluate(r, hist.bars, funding)
        except Exception:
            log.exception("Adaptive settlement deferred")
        with studies.connect() as db:
            db.execute(
                "UPDATE adaptive_log SET result=?,settled=?,retry=? WHERE id=? AND settled IS NULL",
                (
                    record_json.dumps(results) if results else None,
                    now if results else None,
                    now + 900000,
                    r["id"],
                ),
            )


def comparable(r):
    arms = r["results"]
    return (
        arms
        and arms["original"]["acted"]
        and r["data"].get("inputs_hashes")
        and r["data"]["volatility"] is not None
        and all(
            not a.get("ambiguous") and a["funding_r"] is not None for k, a in arms.items() if k != "opposite"
        )
    )


def non_overlapping(ordered):
    """Reserve the entire first window even if its outcome later proves unusable."""
    boundary = {}
    for r in ordered:
        symbol = r["symbol"]
        if r["start"] < boundary.get(symbol, 0):
            continue
        boundary[symbol] = r["end"]
        yield r


def independent(rows):
    ordered = sorted(rows, key=lambda x: (x["start"], x["stream"] != "paper"))
    return filter(comparable, non_overlapping(ordered))


def settled_rows(db, scope, now):
    # One statement keeps metadata and payloads on the same SQLite snapshot.
    # Decode only independent windows. A late settlement is reconsidered on every replay.
    ordered = db.execute(
        """SELECT * FROM adaptive_log WHERE scope=? AND result IS NOT NULL AND settled<=?
           ORDER BY start""",
        (scope, now),
    )
    # Preserve the original stable order for ties, including simultaneous markets.
    prioritized = (
        row
        for _, group in groupby(ordered, key=lambda r: r["start"])
        for row in sorted(group, key=lambda r: r["stream"] != "paper")
    )
    return filter(comparable, map(unpack, non_overlapping(prioritized)))


def qualify(rows, m):
    return score_choices(rows, [decide(r["data"], r["plans"], m)["choice"] for r in rows])


def score_choices(rows, choices):
    results = [r["results"][choice] for r, choice in zip(rows, choices, strict=True)]
    taken = [x for x in results if x["acted"]]
    # Compare over all opportunities, including zero returns on skipped signals.
    if len(taken) < 5 or any(
        sum(x[key] for x in taken) <= max(0, sum(r["results"]["original"][key] for r in rows))
        for key in ("net_r", "stress_r")
    ):
        return None
    loss = sum(x["net_r"] < 0 for x in taken) / len(taken)
    if loss >= sum(r["results"]["original"]["net_r"] < 0 for r in rows) / len(rows):
        return None
    return (loss, -sum(x["net_r"] for x in taken) / len(taken))


def fit(rows, scope, now, settings=None):
    training, calibration, validation = folds(rows)
    if len(training) < 30 or len(calibration) < 60 or len(validation) < 30:
        return []
    candidates = []
    variants = [(False, False), (False, True)]
    if len(training) >= 500:
        variants.append((True, False))
    for tree, loss_aware in variants:
        m = train(training, calibration, tree, loss_context=loss_aware)
        if m is None:
            continue
        options = []
        m["reject"] = getattr(settings, "learning_reject_threshold", 0.3)
        limit = min(getattr(settings, "learning_loss_threshold", 0.2), m["reject"])
        # decide ranks eligible arms by lowest predicted loss first. A stricter
        # threshold can only discard this winner, never select a different arm.
        widest = m | {"threshold": limit}
        predictions = [decide(r["data"], r["plans"], widest) for r in calibration]
        for threshold in sorted({limit, min(0.1, limit), min(0.15, limit)}):
            choices = [p["choice"] if p["loss"] < threshold else "skip" for p in predictions]
            score = score_choices(calibration, choices)
            if score is not None:
                options.append((score, threshold))
        m.update(
            threshold=min(options)[1] if options else limit,
            version=VERSION,
            scope=scope,
            created=now,
            samples=len(training),
            training_hash=json_sha256([r["id"] for r in rows]),
        )
        # Keep the trial in the multiple-testing count even if calibration failed.
        candidates.append((qualify(validation, m) if options else None, m))
    return candidates


def rollback_window(rows):
    used = []
    counts = [0, 0]
    for r in reversed(rows):
        used.append(r | {"candidate": r["previous"]})
        for i, key in enumerate(("active", "previous")):
            counts[i] += int(r["results"][r[key]["choice"]]["acted"])
        if min(counts) >= 100:
            break
    return used[::-1]


def cycle(studies, now, settings=None):
    with studies.connect() as db:
        if disabled(db):
            return
        scopes = [r[0] for r in db.execute("SELECT DISTINCT scope FROM adaptive_log")]
    for scope in scopes:
        with studies.connect() as db:
            s = state(db, scope)
            before = s.copy()
            pending = db.execute(
                "SELECT count(*) FROM adaptive_log WHERE scope=? AND settled IS NULL AND end<?",
                (scope, now - 900000),
            ).fetchone()[0]
            rows = list(settled_rows(db, scope, now))
            trials = db.execute("SELECT count(*) FROM adaptive_models").fetchone()[0]
        s.update(samples=len(rows), overdue=pending, folds=list(map(len, folds(rows))), checked=now)
        deployed = [
            r
            for r in rows
            if r["stream"] == "paper"
            and r["captured"] >= s["since"]
            and r["active"]["version"] == s["active"]
        ]
        events = []
        models = []
        if s["active"] != BASE:
            prior = rollback_window([r for r in deployed if r["previous"]["version"] == s["previous"]])
            drift = compare(prior, trials)
            s["drift"] = drift
            # compare returns previous loss rate minus active loss rate.
            if drift.get("interval", [0, 0])[1] < 0:
                events.append(("automatic rollback", drift))
                s.pop("queued", None)
                s.update(active=s["previous"], previous=BASE, candidate=BASE, since=now)
        if s["candidate"] != BASE:
            forward = [r for r in deployed if r["candidate"]["version"] == s["candidate"]]
            proof = compare(forward, trials)
            s["proof"] = proof
            if len(forward) >= 300 and proof["acted"][1] == 0:
                events.append(("no prospective fills", {"id": s["candidate"]}))
                s["candidate"] = BASE
            elif not pending and proof["pass"]:
                events.append(("promoted", proof | {"id": s["candidate"]}))
                s.update(previous=s["active"], active=s["candidate"], candidate=BASE, since=now)
            elif "gates" in proof and not proof["pass"]:
                events.append(("failed prospective test", proof | {"id": s["candidate"]}))
                s["candidate"] = BASE
        if events and s["candidate"] == BASE and s.get("queued"):
            s.update(candidate=s.pop("queued"), proof={"acted": [0, 0]})
        week = now // (7 * DAY_MS)
        if (
            not events
            and not pending
            and s["week"] != week
            and len(rows) - s["trained"] >= 30
            and s["folds"][0] >= 30
        ):
            models = fit(rows, scope, now, settings)
            s.update(week=week, trained=len(rows))
            passing = [(score, json_sha256(m)) for score, m in models if score is not None]
            if passing:
                s["queued"] = min(passing)[1]
            if s["candidate"] == BASE and s.get("queued"):
                s.update(candidate=s.pop("queued"), proof={"acted": [0, 0]})
            events.append(
                ("weekly fit", {"models": len(models), "selected": s["candidate"], "samples": len(rows)})
            )
        month = now // (30 * DAY_MS)
        if s.get("month") != month:
            s["month"] = month
            events.append(("30-day review", metrics([r for r in rows if now - r["end"] <= 30 * DAY_MS])))
        with studies.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if state(db, scope) != before or disabled(db):
                continue
            for _, m in models:
                db.execute(
                    "INSERT OR IGNORE INTO adaptive_models VALUES(?,?,?,?)",
                    (json_sha256(m), scope, now, record_json.dumps(m)),
                )
            for action, details in events:
                event(db, scope, action, details)
            save(db, scope, s)


def backfill(studies):
    with studies.connect() as db:
        if db.execute("SELECT 1 FROM adaptive_settings WHERE key='imported'").fetchone():
            return
        db.execute("BEGIN IMMEDIATE")
        count = 0
        for r in db.execute(
            """SELECT o.*,s.engine,s.timeframe FROM quant_observations o JOIN quant_studies s ON o.study=s.id
                WHERE o.data IS NOT NULL AND o.detail='on_time' AND o.captured_at BETWEEN o.close_at AND o.close_at+?""",
            (ADMISSION_MS,),
        ):
            d = record_json.loads(r["data"])
            if not d["champion"] or not d["inputs_hashes"] or d["volatility"] is None:
                continue
            if db.execute(
                "SELECT 1 FROM adaptive_log WHERE scope=? AND symbol=? AND start=?",
                (
                    r["engine"] + "/" + r["timeframe"],
                    r["symbol"],
                    r["close_at"] + Timeframe(r["timeframe"]).ms,
                ),
            ).fetchone():
                continue
            record(db, r["engine"], r["timeframe"], r["symbol"], d, r["captured_at"], "history")
            count += 1
        db.execute("INSERT INTO adaptive_settings VALUES('imported',?)", (count,))
        event(db, "all", "compatible paper history", {"imported": count})


async def worker(studies, history, settings=None, *, fit_slot: asyncio.Lock | None = None):
    next_check = 0
    while True:
        try:
            now = int(time.time() * 1000)
            await asyncio.to_thread(backfill, studies)
            await settle(studies, history, now)
            if now >= next_check:
                async with fit_slot or asyncio.Lock():
                    await asyncio.to_thread(cycle, studies, now, settings)
                next_check = now + 900000
        except Exception:
            log.exception("Adaptive cycle deferred")
        await asyncio.sleep(30)


def tags(r):
    d = r["data"]
    c = d["context"]
    a = r["results"]["original"]
    labels = [
        {0: "sideways", 1: "uptrend", -1: "downtrend"}[d["trend"]],
        str(c.get("setup") or "unknown setup"),
        f"UTC {d['as_of'] % DAY_MS // (DAY_MS // 3) * 8:02d}h session",
    ]
    if c.get("higher") in ("long", "short") and c["higher"] != d["champion"]["side"]:
        labels.append("higher timeframe conflict")
    if (d["volatility"] or 0) >= 0.8:
        labels.append("high volatility")
    if a["net_r"] < 0:
        if a.get("gross_r", -1) >= 0 and a.get("funding_r") is not None:
            labels.append("fees or funding erased gross gain")
        if a.get("cost_r", 0) >= 1:
            labels.append("execution cost reached the full stop distance")
        if r["results"].get("opposite", CASH)["net_r"] > 0:
            labels.append("opposite profitable")
        if a.get("exit") == "sl" and "break" in str(c.get("setup")).lower():
            labels.append("failed breakout")
        if a.get("exit") == "expired":
            labels.append("target missed")
        if a.get("recovered"):
            labels.append("recovery after stop")
    return labels


def metrics(rows):
    def summary(arms):
        trades = [a for a in arms if a["acted"]]
        n = len(trades)
        detailed = [
            a
            for a in trades
            if all(a.get(k) is not None for k in ("gross_r", "cost_r", "funding_r"))
            and not a.get("ambiguous")
        ]
        return {
            "n": n,
            "loss": sum(a["net_r"] < 0 for a in trades) / n if n else None,
            "win": sum(a["net_r"] > 0 for a in trades) / n if n else None,
            "net": sum(a["net_r"] for a in trades),
            "costs": {
                "n": len(detailed),
                "gross": sum(a["gross_r"] for a in detailed),
                "execution": sum(a["cost_r"] for a in detailed),
                "funding": sum(a["funding_r"] for a in detailed),
                "erased": sum(a["gross_r"] >= 0 > a["net_r"] for a in detailed),
                "losingTargets": sum(a.get("exit") == "tp" and a["net_r"] < 0 for a in detailed),
                "overRisk": sum(a["cost_r"] >= 1 for a in detailed),
                "maxCost": max((a["cost_r"] for a in detailed), default=None),
            },
        }

    skipped = [r["results"]["original"]["net_r"] for r in rows if r["active"]["choice"] == "skip"]
    return {
        "original": summary([r["results"]["original"] for r in rows]),
        "adaptive": summary([r["results"][r["active"]["choice"]] for r in rows]),
        "sameDecisions": bool(rows) and all(r["active"]["choice"] == "original" for r in rows),
        "avoided": sum(x < 0 for x in skipped),
        "missed": sum(x > 0 for x in skipped),
    }


def stream_metrics(valid, counts):
    """Keep imported paths, on-time paper observations and dashboard captures separate."""
    streams = {}
    for stream in ("paper", "history", "live"):
        group = [r for r in valid if r["stream"] == stream]
        by_market = defaultdict(list)
        for row in group:
            by_market[row["symbol"]].append(row)
        attempts, settled = counts.get(stream, (0, 0))
        streams[stream] = {
            "count": attempts,
            "completed": settled,
            "excluded": settled - len(group),
            "metrics": metrics(group),
            "markets": {symbol: metrics(data) for symbol, data in sorted(by_market.items())},
        }
    return streams


def paper_windows(rows):
    """Select forward windows across timeframes per symbol, before checking the outcome."""
    paper = list(independent(r for r in rows if r["stream"] == "paper"))

    def totals(arms):
        trades = [a for a in arms if a["acted"]]
        return {
            "fills": len(trades),
            "net": sum(a["net_r"] for a in trades),
            "stress": (
                sum(a["stress_r"] for a in trades)
                if all(a.get("stress_r") is not None for a in trades)
                else None
            ),
        }

    return {
        "count": len(paper),
        "original": totals(r["results"]["original"] for r in paper),
        "adaptive": totals(r["results"][r["active"]["choice"]] for r in paper),
        "sameDecisions": all(r["active"]["choice"] == "original" for r in paper),
    }


def report(studies, offset=0):
    with studies.connect() as db:
        # Counts and outcomes must describe the same instant even while a worker settles a trade.
        db.execute("BEGIN")
        states = {
            scope: record_json.loads(blob) for scope, blob in db.execute("SELECT * FROM adaptive_state")
        }
        events = [
            dict(at=at, scope=scope, action=action, details=record_json.loads(blob))
            for at, scope, action, blob in db.execute(
                "SELECT * FROM adaptive_events ORDER BY rowid DESC LIMIT 30"
            )
        ]
        counts = {
            stream: (n, done)
            for stream, n, done in db.execute(
                """SELECT stream, count(*), count(result) FROM adaptive_log
                   WHERE result IS NOT NULL OR settled IS NULL GROUP BY stream"""
            )
        }
        rows = [
            unpack(r)
            for r in db.execute("SELECT * FROM adaptive_log WHERE result IS NOT NULL ORDER BY start,id")
        ]
        paused = disabled(db)
    groups = defaultdict(list)
    for r in rows:
        if any(
            a.get("ambiguous") or a["funding_r"] is None for k, a in r["results"].items() if k != "opposite"
        ):
            continue
        groups[r["symbol"] + " " + r["tf"] + " " + tags(r)[0]].append(r)
    valid = [r for g in groups.values() for r in g]
    streams = stream_metrics(valid, counts)
    streams["paper"]["windows"] = paper_windows(rows)
    months = defaultdict(list)
    for r in valid:
        months[time.strftime("%Y-%m", time.gmtime(r["start"] / 1000))].append(r)
    reviews = []
    for r in rows[::-1][offset : offset + 10]:
        reviews.append(
            {k: r[k] for k in ("id", "symbol", "tf", "start", "stream", "plans", "results", "active")}
            | {
                "tags": tags(r),
                "basis": ((r["original"] or {}).get("plan") or {}).get("basis", []),
                "confidence": r["data"]["confidence"],
                "lossContext": r["data"].get("loss_context"),
            }
        )
    return dict(
        paused=paused,
        count=sum(n for n, _ in counts.values()),
        completed=sum(done for _, done in counts.values()),
        states=states,
        events=events,
        metrics=metrics(valid),
        streams=streams,
        groups={k: metrics(g) for k, g in groups.items()},
        months={k: metrics(g) for k, g in months.items()},
        reviews=reviews,
    )
