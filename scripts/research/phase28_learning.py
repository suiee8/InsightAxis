"""Append non-overlapping descriptive barriers after the pinned Phase 27 cutoff."""

import math
from collections import Counter, defaultdict, deque
from pathlib import Path

import numpy as np
from insightaxis_api.ledger import plan_cells
from insightaxis_api.ledger.automation import (
    MINUTES,
    SCOPES,
    SYMBOLS,
    VERSION,
    atomic,
    encode,
    now,
    put,
    read,
    sha,
    snapshot,
)
from phase28_data import DAY, ROOT, START, epoch, load_day


class Window:
    def __init__(self, tf, tick):
        self.step = MINUTES[tf] * 60000
        self.tick = tick
        self.events = deque()
        self.results = {"long": [], "short": []}
        self.excluded = {"long": Counter(), "short": Counter()}
        self.gaps = []
        self.n = 0
        self.reset()

    def reset(self):
        self.bars = deque(maxlen=70)
        self.atr = 0
        self.refs = deque(maxlen=50)
        self.features = deque(maxlen=50)
        self.i = 0
        self.events.clear()

    def day(self, doc, tf):
        if tf in doc["gaps"]:
            self.reset()
            self.gaps.append(doc["day"])
            return
        self.events.extend(doc["events"] or [[doc["bars"][tf][0][0], None, None]])
        for bar in doc["bars"][tf]:
            if self.bars:
                prev = self.bars[-1][4]
                if bar[0] != self.bars[-1][0] + self.step:
                    raise ValueError("Noncontiguous data")
                tr = max(bar[2], prev) - min(bar[3], prev)
                self.atr = (
                    self.atr + tr / 14
                    if self.i <= 14
                    else (13 * self.atr + 2 * tr) / 15
                )
            self.bars.append(bar)
            self.refs.append(self.atr)
            self.features.append(context_at(doc, self.step, bar[0] + self.step))
            if self.i >= 70 and (self.i - 70) % 49 == 0:
                for side, sign in (("long", 1), ("short", -1)):
                    self.observe(side, sign)
            self.i += 1
            self.n += 1
            while self.events and self.events[0][0] + 86400000 < self.bars[0][0]:
                self.events.popleft()

    def observe(self, side, sign):
        # Last 20 decision bars, a full delay bar, then 48 future bars.
        bars = list(self.bars)
        past = bars[-69:-49]
        window = bars[-48:]
        entry = window[0][1]
        ref = self.refs[0]
        reject = self.excluded[side]
        if ref <= 0:
            reject["range"] += 1
            return
        floor = entry * 0.0024 / (0.15 + 0.0012 * sign)
        distance = math.ceil(max(ref, floor) / self.tick) * self.tick
        if distance > 3 * ref:
            anchor = min(r[3] for r in past) if sign > 0 else max(r[2] for r in past)
            distance = sign * (entry - anchor)
            if distance < max(0.75 * ref, floor):
                reject["costOrStop"] += 1
                return
        target, stop = entry + sign * 2 * distance, entry - sign * distance
        if min(target, stop) <= 0:
            reject["levels"] += 1
            return
        runup = adverse = 0.0
        for b in window:
            high, low = (b[2], b[3]) if sign > 0 else (b[3], b[2])
            win = sign * (high - target) >= 0
            loss = sign * (low - stop) <= 0
            runup = max(runup, sign * (high - entry) / distance)
            adverse = max(adverse, sign * (entry - low) / distance)
            if not (win or loss):
                continue
            if win and loss:
                reject["ambiguous"] += 1
                return
            carry = 0.0
            for t, rate, mark in self.events:
                if rate is None:
                    if t < b[0] + self.step and t + 86400000 > window[0][0]:
                        carry = None
                        break
                elif b[0] < t < b[0] + self.step:
                    carry = None
                    break
                elif window[0][0] < t <= b[0]:
                    carry -= sign * rate * mark / distance
            cost = 0.0012 * (entry + (target if win else stop)) / distance
            net = (2 if win else -1) - cost + carry if carry is not None else None
            slope = (past[-1][4] - past[0][4]) / ref
            move = sign * (entry - past[-1][4]) / distance
            regime = (
                "range"
                if abs(slope) < 1
                else "aligned"
                if slope * sign > 0
                else "opposed"
            )
            self.results[side].append(
                (
                    window[0][0] - self.step,
                    int(win),
                    carry,
                    net,
                    runup,
                    adverse,
                    regime,
                    cost,
                    move,
                    distance / ref,
                    self.features[0],
                )
            )
            return
        reject["timeout"] += 1


def context_at(doc, step, t):
    """Lag contextual measurements to completed buckets. Never change an entry."""
    if "1m" not in doc["bars"]:
        return {}
    offset = t - doc["bars"]["1m"][0][0]
    idx = offset // 300000 - 1
    tags = {}
    interest = doc.get("oi", [])
    if idx > 0 and interest:
        tags["OI"] = (
            "rising"
            if interest[idx] > interest[idx - 1]
            else "falling"
            if interest[idx] < interest[idx - 1]
            else "flat"
        )
    for minutes in sorted(MINUTES.values()):
        if minutes * 60000 <= step or minutes * 60000 % step:
            continue
        key = next(k for k, m in MINUTES.items() if m == minutes)
        pos = offset // (minutes * 60000) - 1
        if pos >= 0 and key not in doc["gaps"] and key in doc["bars"]:
            higher = doc["bars"][key][pos]
            tags["higher"] = (
                "up"
                if higher[4] > higher[1]
                else "down"
                if higher[4] < higher[1]
                else "flat"
            )
        break
    extras = doc.get("context", {})
    depth = extras.get("bookDepth", {}).get(str(idx), {})
    if "-0.2" in depth and "0.2" in depth:
        tags["depth"] = "bid heavy" if depth["-0.2"] > depth["0.2"] else "ask or equal"
    tape = extras.get("aggTrades", {}).get(str(offset // 60000 - 1))
    if tape:
        tags["takers"] = "buy" if tape[2] * 2 > tape[1] else "sell or equal"
    mark = extras.get("markPriceKlines", {}).get(str(idx))
    index = extras.get("indexPriceKlines", {}).get(str(idx))
    if mark and index:
        tags["basis"] = "positive" if mark > index else "nonpositive"
    return tags


def mean(rows):
    return sum(rows) / len(rows) if rows else None


def update(base, observations):
    if not observations:
        return base
    n = base["n"] + len(observations)
    hits = base["hits"] + sum(x[1] for x in observations)
    known = [x[2] for x in observations if x[2] is not None]
    fn = base["fundingN"] + len(known)
    carry = ((base["carry"] or 0) * base["fundingN"] + sum(known)) / fn if fn else None
    a, b = hits + 4 / 3, n - hits + 8 / 3
    draws = np.random.default_rng(104729).beta(a, b, 100000)
    return {
        **base,
        "hits": hits,
        "n": n,
        "recent": base["recent"] + len(observations),
        "first": base["first"] or observations[0][0],
        "last": observations[-1][0],
        "fundingN": fn,
        "carry": carry,
        "p": a / (a + b),
        "priorShare": 4 / (n + 4),
        "interval": np.quantile(draws, [0.025, 0.975]).tolist(),
        "added": len(observations),
    }


def diagnostics(rows, rejected):
    net = [r[3] for r in rows if r[3] is not None]
    groups = defaultdict(list)
    total = peak = dd = 0
    for r in rows:
        if r[3] is None:
            continue
        total += r[3]
        peak = max(peak, total)
        dd = max(dd, peak - total)
        groups[r[6]].append(r[3])
        for kind, label in r[10].items():
            groups[kind + " " + label].append(r[3])
    return {
        "n": len(rows),
        "comparable": len(net),
        "wins": sum(r[1] for r in rows),
        "losses": sum(1 - r[1] for r in rows),
        "meanNet": mean(net),
        "avgWin": mean([x for x in net if x > 0]),
        "avgLoss": mean([x for x in net if x <= 0]),
        "drawdown": dd if net else None,
        "belowPeak": peak - total if net else None,
        "mfe": mean([x[4] for x in rows]),
        "mae": mean([x[5] for x in rows]),
        "meanCost": mean([x[7] for x in rows]),
        "entryMove": mean([x[8] for x in rows]),
        "stopATR": mean([x[9] for x in rows]),
        "excluded": dict(rejected),
        "regimes": {k: {"n": len(v), "meanNet": mean(v)} for k, v in groups.items()},
    }


def score_published(rows, baseline, versions):
    """Brier loss on resolved barriers, using only estimates published before entry."""
    errors = []
    changed = 0
    index = 0
    for row in rows:
        t, hit = row[:2]
        while index < len(versions) and versions[index][0] < t:
            index += 1
        if index:
            p = versions[index - 1][1]
            changed += int(p != baseline)
            errors.append(((p - hit) ** 2, (baseline - hit) ** 2))
    return {
        "n": len(errors),
        "changed": changed,
        "brier": mean([x for x, _ in errors]),
        "baseline": mean([y for _, y in errors]),
    }


def build(end):
    baseline = plan_cells._read(plan_cells.PATH, plan_cells.PATH.stat().st_mtime_ns)
    if baseline["cutoff"] != epoch(START) or not epoch(START) < epoch(end) <= now():
        raise ValueError("Invalid baseline or cutoff")
    history = sorted(
        (
            v
            for v in read(ROOT / "history.json", [])
            if "rates" in v and v["cutoff"] <= v["at"]
        ),
        key=lambda v: v["at"],
    )
    performance = {}
    cells = {}
    coverage = {}
    metrics = {}
    for symbol in SYMBOLS:
        windows = {
            tf: Window(tf, 0.1 if symbol == "BTCUSDT" else 0.01) for tf in MINUTES
        }
        receipts = []
        funding_n = oi_n = 0
        for i in range((end - START).days):
            day = START + i * DAY
            doc = load_day(symbol, day)
            if not doc:
                raise ValueError("Missing day")
            if symbol == "XAGUSDT" and day == START and doc["gaps"]:
                from silver_v2 import historical

                _, proof = historical(day, doc)
                doc = {**doc, "proof": proof, "gaps": []}
            if symbol == "XAGUSDT" and day > START + DAY and doc["gaps"]:
                from phase25_forward import checked
                from silver_v2 import OLD, session

                meta, proof = session(
                    symbol, day, checked(OLD / f"{symbol}-{day}.json"), doc
                )
                if proof and "error" not in proof and not any(meta["gaps"].values()):
                    doc = {**doc, "proof": proof, "gaps": []}
            receipts.append(sha(encode(doc)))
            if symbol == "XAGUSDT" and day == START and not doc["oi"]:
                import json

                from oi_v1 import AUDIT, pinned, recovered

                source = json.loads(pinned(Path("docs/blocker-audit.json"), AUDIT))
                receipt = source["quarantine"][f"{symbol}/{day}"]
                doc["oi"] = [x[1] for x in recovered(symbol, day, receipt)]
                receipts.append(receipt["derived"])
            doc["context"] = {}
            for kind in (
                "markPriceKlines",
                "indexPriceKlines",
                "bookDepth",
                "aggTrades",
            ):
                extra = read(ROOT / "context" / symbol / f"{day}-{kind}.json")
                if extra and extra["source"] == "archive":
                    if (extra["symbol"], extra["day"], extra["kind"]) != (
                        symbol,
                        str(day),
                        kind,
                    ):
                        raise ValueError("Wrong archive identity")
                    doc["context"][kind] = extra["values"]
                    receipts.append(sha(encode(extra)))
            funding_n += len(doc["events"])
            oi_n += len(doc["oi"])
            for tf, w in windows.items():
                w.day(doc, tf)
        for tf, w in windows.items():
            key = symbol + "/" + tf
            old = baseline["cells"][key]
            h = sha(encode([old["hash"], receipts, key]))
            cells[key] = {
                **old,
                "hash": h,
                "periodEnd": epoch(end),
                "source": old["source"] + " + Binance USD-M daily receipts",
                "bars": old["bars"] + w.n,
                "sides": {k: update(old["sides"][k], v) for k, v in w.results.items()},
            }
            coverage[key] = {
                "bars": w.n,
                "total": cells[key]["bars"],
                "gaps": w.gaps,
                "funding": funding_n,
                "oi": oi_n,
                "hash": h,
            }
            performance[key] = {
                side: score_published(
                    w.results[side],
                    old["sides"][side]["p"],
                    [(v["at"], v["rates"][key][i]) for v in history],
                )
                for i, side in enumerate(("long", "short"))
            }
            metrics[key] = {
                k: diagnostics(v, w.excluded[k]) for k, v in w.results.items()
            }
    return {
        "version": VERSION,
        "parent": plan_cells.DIGEST,
        "generator": sha(Path(__file__).read_bytes()),
        "published": now(),
        "cutoff": epoch(end),
        "start": epoch(START),
        "cells": cells,
        "coverage": coverage,
        "metrics": metrics,
        "publishedScores": performance,
    }


def publish(folder, doc):
    if (
        set(doc["cells"]) != SCOPES
        or doc["parent"] != plan_cells.DIGEST
        or doc["version"] != VERSION
    ):
        raise ValueError("Wrong scope or parent")
    for row in doc["cells"].values():
        for v in row["sides"].values():
            if not (
                0 <= v["hits"] <= v["n"]
                and 0 <= v["fundingN"] <= v["n"]
                and 0 <= v["interval"][0] <= v["p"] <= v["interval"][1] <= 1
                and (v["last"] or 0) < doc["cutoff"]
            ):
                raise ValueError("Invalid posterior")
    old = snapshot(folder, now())
    if (
        not epoch(START) < doc["cutoff"] <= doc["published"] <= now()
        or old
        and old[0]["cutoff"] > doc["cutoff"]
    ):
        raise ValueError("Invalid update time")
    if (
        old
        and old[2] == "current"
        and old[0].get("publishedScores") == doc.get("publishedScores")
        and old[0].get("metrics") == doc.get("metrics")
        and old[0].get("coverage") == doc.get("coverage")
        and old[0]["cutoff"] == doc["cutoff"]
        and old[0]["cells"] == doc["cells"]
        and old[0]["generator"] == doc["generator"]
    ):
        return old[1]
    raw = encode(doc)
    key = sha(raw)
    atomic(folder / "versions" / (key + ".json"), raw)
    if old:
        put(folder / "previous.json", {"digest": old[1]})
    put(folder / "current.json", {"digest": key})
    return key


if __name__ == "__main__":
    from datetime import UTC, datetime

    doc = build(datetime.now(UTC).date())
    print(
        publish(ROOT, doc),
        sum(m["n"] for pair in doc["metrics"].values() for m in pair.values()),
    )
