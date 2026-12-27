"""Owner-approved daily input reconciliation. No changes to capture, settlement or review."""

import sqlite3
from contextlib import closing
from datetime import UTC, datetime

from forward_health import inspect
from phase25_data import DAY, END, ROOT, SYMBOLS, acquire, capacity
from phase25_forward import atomic, checked, now, run


def collect(report):
    capacity()
    health = inspect(report)
    today = datetime.fromisoformat(health["at"]).date()
    blocked = {r["id"] for r in health["trials"] if r["blocked"]}
    clock = now()
    if datetime.fromtimestamp(clock / 1000, UTC).date() != today:
        raise ValueError("Day changed during validation")
    with closing(sqlite3.connect(ROOT / "forward.sqlite")) as db:
        problems = run(report, db, clock, blocked)

    progress = checked(ROOT / "progress.json")
    progress["amendments"] = health["amendments"]
    atomic(ROOT / "progress.json", progress)

    if problems:
        from insightaxis_api.ledger.automation import put

        put(ROOT / "last-capture-errors.json", {"at": clock, "errors": problems})
        raise ValueError("Capture unavailable for " + str(len(problems)) + " trials")

    # Preserve the one-symbol-per-pass limit and never replace a receipt.
    for i in range((today - END).days):
        day = END + i * DAY
        for symbol in SYMBOLS:
            path = ROOT / f"{symbol}-{day}.json"
            if not path.exists():
                atomic(path, acquire(symbol, day, day + DAY)[2])
                return False
    return not any("error" in proof for proof in health["amendments"])
