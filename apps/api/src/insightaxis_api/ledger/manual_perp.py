"""Discretionary journal. No writes into engine, replay, quant or forward evidence."""

import asyncio
import hashlib
import logging
import math
import time
from collections import Counter

import numpy as np
from fastapi import HTTPException

from insightaxis_api import record_json

from ..feed_integrity import valid_ohlcv
from ..timeframes import Timeframe
from .dossiers import attribution, outcome
from .perp_models import settle
from .resolve import HORIZON_BARS, Resolution
from .stats import wilson
from .temporal_risk import MIN_DAYS, interval, samples

DISCRETIONARY = "Plan available (unvalidated, discretionary)"
TIERS = ("Evidence-qualified", DISCRETIONARY, "No trade")
SCHEMA = """
CREATE TABLE IF NOT EXISTS plan_observations (
 id TEXT PRIMARY KEY, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
 captured INTEGER NOT NULL, tier TEXT NOT NULL, fingerprint TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS manual_perp (
 id TEXT PRIMARY KEY, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
 captured INTEGER NOT NULL, due INTEGER NOT NULL, dossier BLOB NOT NULL, result BLOB
);
CREATE INDEX IF NOT EXISTS manual_due ON manual_perp(due) WHERE result IS NULL;
"""
log = logging.getLogger(__name__)


def record(studies, receipt, candidate, now):
    from .quant_studies import MAX_LOCAL_BYTES

    key = hashlib.sha256(f"manual/{receipt}/{candidate}".encode()).hexdigest()
    with studies.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM manual_perp WHERE id=?", (key,)).fetchone():
            return {"id": key, "stream": "MANUAL"}
        row = db.execute("SELECT * FROM perp_journal WHERE id=?", (receipt,)).fetchone()
        if not row:
            raise HTTPException(404, "Analyze again to refresh the preview.")
        packet = record_json.loads(row["body"])
        tf = Timeframe(row["timeframe"])
        if not 0 <= now - row["captured"] < tf.ms or not tf.ms <= now - packet.get("asOf", now) < 2 * tf.ms:
            raise HTTPException(409, "This preview has expired. Analyze the latest close.")
        plan = next((p for p in packet.get("candidates", []) if p["id"] == candidate), None)
        if (
            not plan
            or plan.get("kind") != "market"
            or plan.get("multiple") not in (1, 2)
            or plan.get("side") not in ("long", "short")
        ):
            raise HTTPException(422, "Invalid preview.")
        tier=packet.get("tier")
        if tier is not None:
            if (tier!=DISCRETIONARY or packet.get("best")!=plan or plan.get("reasons")
                    or now-row["captured"]>=60000):
                raise HTTPException(409,"Only the current selected discretionary plan can be logged.")
        risk = abs(plan["entry"]-plan["stop"]) if tier else packet["atr"]
        if not math.isfinite(risk) or not 0 < risk < plan["entry"] / 3:
            raise HTTPException(422, "Invalid risk distance.")
        if (
            db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0]
            >= MAX_LOCAL_BYTES
        ):
            raise HTTPException(507, "Paper storage budget reached.")
        start = (now // tf.ms + 1) * tf.ms
        dossier = dict(
            stream="MANUAL",
            coverage="captured",
            analysis=packet,
            tier=tier,
            preview=plan,
            receipt=receipt,
            features={"regime": packet["regime"], "atr": risk},
            start=start,
            decision_at=now,
        )
        db.execute(
            "INSERT INTO manual_perp VALUES(?,?,?,?,?,?,NULL)",
            (key, row["symbol"], tf.value, now, start + HORIZON_BARS * tf.ms + 15000, record_json.dumps(dossier)),
        )
    return {"id": key, "stream": "MANUAL"}


def resolve_manual(doc, bars, tf, funding):
    plan = doc["preview"]
    entry = float(bars.o[0])
    sign = 1 if plan["side"] == "long" else -1
    distance = doc["features"]["atr"]
    filled = dict(
        side=plan["side"],
        kind="market",
        entry=entry,
        stop=entry - sign * distance,
        target1=entry + sign * plan["multiple"] * distance,
        created_at=doc["start"],
        timeframe=tf.value,
        invalidation=None,
    )
    if doc.get("tier"):
        # Keep the displayed levels fixed. A gap through either level cancels the paper fill.
        filled.update(stop=plan["stop"],target1=plan["targets"][0])
        risk=sign*(entry-filled["stop"])
        reward=sign*(filled["target1"]-entry)
        config=doc["analysis"]["policy"]
        if (risk<=0 or reward<config["minRR"]*risk or
            .0012*(entry+filled["stop"])>config["maxCost"]*risk/100):
            return {"acted":False,"reason":"Opening gap or execution costs invalidated the plan."}
    if min(filled["stop"], filled["target1"]) <= 0:
        return {"acted": False, "reason": "invalid fill"}
    result = settle(filled, bars, doc["start"], tf, funding)
    if not result or not result["acted"]:
        return result
    n = (result["exit_at"] - doc["start"]) // tf.ms
    res = Resolution(
        result["exit"],
        result["exit_price"],
        result["exit_at"] - tf.ms,
        result["gross_r"],
        result["ambiguous"],
        int(n),
    )
    observed = outcome(filled, bars, res, tf.ms)
    observed.update(result)
    observed["fill"] = filled
    if result["net_r"] is not None:
        later = bars.h[n:] >= filled["target1"] if sign == 1 else bars.l[n:] <= filled["target1"]
        observed["attribution"] = attribution(filled, doc, observed, later_target=bool(np.any(later)))
    return observed


def pending(studies, now):
    with studies.connect() as db:
        return [
            dict(r)
            for r in db.execute(
                "SELECT * FROM manual_perp WHERE result IS NULL AND due<=? ORDER BY due LIMIT 8", (now,)
            )
        ]


def finish(studies, key, result, now):
    with studies.connect() as db:
        db.execute(
            "UPDATE manual_perp SET result=?,due=? WHERE id=? AND result IS NULL",
            (record_json.dumps(result) if result else None, now + 300000, key),
        )


async def cycle(studies, history, now):
    for row in await asyncio.to_thread(pending, studies, now):
        result = None
        try:
            doc = record_json.loads(row["dossier"])
            tf = Timeframe(row["timeframe"])
            start = doc["start"]
            end = start + HORIZON_BARS * tf.ms
            symbol = row["symbol"]
            res = await history.get("binance", symbol, tf, limit=HORIZON_BARS, since=start, end=end - tf.ms)
            if (
                not res.stale
                and valid_ohlcv(res.bars)
                and np.array_equal(res.bars.ts, np.arange(start, end, tf.ms))
            ):
                funding = await history.providers["binance"].paper_funding(symbol, start, end)
                if funding is not None or now >= end + 12 * 3600000:
                    result = resolve_manual(doc, res.bars, tf, funding)
        except Exception as exc:
            log.warning("Manual settlement deferred (%s)", type(exc).__name__)
        await asyncio.to_thread(finish, studies, row["id"], result, now)


async def run_manual(studies, history):

    while True:
        try:
            await cycle(studies, history, int(time.time() * 1000))
        except Exception as exc:
            log.warning("Manual journal deferred (%s)", type(exc).__name__)
        await asyncio.sleep(30)


def mean_interval(days, net):
    if len(set(days)) < MIN_DAYS:
        return None
    day = np.array(days) - min(days)
    totals = np.bincount(day, weights=net)
    counts = np.bincount(day)
    indices = samples(len(counts))
    n = counts[indices].sum(1)
    return interval(totals[indices].sum(1)[n > 0] / n[n > 0])


def results(studies):
    recent = []
    net = []
    days = []
    hits = 0
    bins = {}
    losses = Counter()
    total = 0
    tiers={k:{"observations":0,"logged":0,"settled":0,"comparable":0,"netSum":0.0,"nextDue":None} for k in TIERS}
    with studies.connect() as db:
        for entry in db.execute("SELECT tier,count(*) n,min(captured) first,max(captured) last FROM plan_observations GROUP BY tier"):
            tiers[entry["tier"]].update(observations=entry["n"],first=entry["first"],last=entry["last"])
        for row in db.execute("SELECT * FROM manual_perp ORDER BY captured DESC"):
            total += 1
            doc = record_json.loads(row["dossier"])
            out = record_json.loads(row["result"]) if row["result"] else None
            plan = doc["preview"]
            if doc.get("tier") in tiers:
                group=tiers[doc["tier"]]
                group["logged"]+=1
                if out is None:
                    group["nextDue"]=min(group["nextDue"] or row["due"],row["due"])
                else:
                    group["settled"]+=1
                    if out.get("acted") and out.get("net_r") is not None and not out.get("ambiguous"):
                        group["comparable"]+=1
                        group["netSum"]+=out["net_r"]
            if len(recent) < 30:
                recent.append(
                    dict(
                        id=row["id"],
                        tier=doc.get("tier"),
                        symbol=row["symbol"],
                        timeframe=row["timeframe"],
                        side=plan["side"],
                        captured=row["captured"],
                        result=out,
                        multiple=plan["multiple"],
                    )
                )
            if not out or out.get("net_r") is None or out.get("ambiguous"):
                continue
            net.append(out["net_r"])
            days.append(row["captured"] // 86400000)
            hit = int(out["exit"] == "tp")
            hits += hit
            attr = out.get("attribution") or {}
            losses.update(attr.get("ex_ante", []) + attr.get("ex_post", []))
            p = (plan.get("base") or {}).get("probability")
            if p is not None:
                b = bins.setdefault(min(4, int(5 * p)), [0, 0, 0.0])
                b[0] += 1
                b[1] += hit
                b[2] += p
    n = len(net)
    return dict(
        stream="MANUAL",
        total=total,
        tiers=tiers,
        clock=int(time.time()*1000),
        fingerprint=hashlib.sha256(record_json.dumps(tiers,sort_keys=True)).hexdigest(),
        recent=recent,
        n=n,
        mean=float(np.mean(net)) if n else None,
        meanInterval=mean_interval(days, net),
        hitRate=hits / n if n else None,
        interval=wilson(hits, n) if n else None,
        attribution=dict(losses),
        calibration=[
            dict(n=count, expected=expected / count, observed=k / count, interval=wilson(k, count))
            for _, (count, k, expected) in sorted(bins.items())
        ],
    )
