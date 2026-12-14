"""Verify the Phase 25 collector and list blockers without capturing or settling trials."""

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

from phase25_data import DAY, END, INTERVALS, ROOT, SYMBOLS
from phase25_forward import checked, due, fingerprint, journal, spans
from phase25_replay import LEGACY, family_for, specs_for
from phase25_tick import FAMILY
from silver_v1 import session


def stamp(ms):
    return datetime.fromtimestamp(ms / 1000, UTC).isoformat()


def inspect(doc=None):
    now = datetime.now(UTC)
    clock = int(now.timestamp() * 1000)
    if doc is None:
        doc = json.loads(Path("docs/phase25.json").read_bytes())
    family = doc["family"]
    parent = json.loads(LEGACY.read_bytes())["family"]
    if fingerprint(family) != FAMILY or family_for(parent, family["inputs"]) != family:
        raise ValueError("Study identity changed")
    specs = specs_for(family)
    if len(specs) != len(doc["trials"]) or specs != {
        row["id"]: row["spec"] for row in doc["trials"]
    }:
        raise ValueError("Registration mismatch")
    sessions = {}
    amendments = []
    for i in range((now.date() - END).days):
        day = END + i * DAY
        for symbol in SYMBOLS:
            path = ROOT / f"{symbol}-{day}.json"
            raw = checked(path) if path.exists() else None
            sessions[symbol, day], proof = session(symbol, day, raw)
            if proof:
                amendments.append(proof)
    report = {
        "at": now.isoformat(),
        "family": FAMILY,
        "sessions": len(sessions),
        "amendments": amendments,
        "trials": [],
    }
    db = sqlite3.connect(
        (ROOT / "forward.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    )
    registry = sqlite3.connect(
        (ROOT / "trials.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    )
    try:
        for trial in doc["trials"]:
            key = trial["id"]
            pair = registry.execute(
                "SELECT request,result FROM learning_trials_v1 WHERE id=?", (key,)
            ).fetchone()
            if not pair or [json.loads(x) for x in pair] != [
                trial["spec"],
                trial["result"],
            ]:
                raise ValueError("Registry drift")
            spec = specs[key]
            s, tf = spec["symbol"], spec["timeframe"]
            reasons = {
                str(day): "missing" if not meta else "quarantined"
                for (symbol, day), meta in sessions.items()
                if s == symbol and (meta is None or not list(spans(tf, meta, 1)))
            }
            records = journal(db, key)
            captured = {t for t, kind in records if kind == "decision"}
            settled = {t for t, kind in records if kind == "settlement"}
            scheduled = list(due(spec, spec["forward"][-1]))
            if not settled <= captured <= set(scheduled):
                raise ValueError("Unexpected journal timestamps")
            missed = sum(
                t + INTERVALS[tf] <= clock and t not in captured for t in scheduled
            )
            slot = next(
                (
                    stamp(t)
                    for t in scheduled
                    if t + INTERVALS[tf] > clock and t not in captured
                ),
                None,
            )
            report["trials"].append(
                {
                    "id": key,
                    "symbol": s,
                    "tf": tf,
                    "blocked": reasons,
                    "next_slot": slot,
                    "captured": len(captured),
                    "settled": len(settled),
                    "missed": missed,
                }
            )
    finally:
        db.close()
        registry.close()
    return report


if __name__ == "__main__":
    data = inspect()
    print(json.dumps({"report": data, "fingerprint": fingerprint(data)}, indent=2))
