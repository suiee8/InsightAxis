"""Daily offline diagnostics. These reports never change the trading policy."""

import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path

from insightaxis_api.ledger.automation import encode, put, read, sha


def restore_check(path):
    """Restore a snapshot in memory, then verify every journal entry."""
    from phase25_forward import journal

    uri = path.resolve().as_uri() + "?mode=ro"
    with (
        closing(sqlite3.connect(uri, uri=True)) as src,
        closing(sqlite3.connect(":memory:")) as restored,
    ):
        src.backup(restored)
        if restored.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("invalid backup")
        entries = restored.execute("SELECT count(*) FROM journal").fetchone()[0]
        verified = sum(
            len(journal(restored, key))
            for (key,) in restored.execute("SELECT DISTINCT id FROM journal")
        )
        if not entries or verified != entries:
            raise ValueError("incomplete or duplicate journal")
    return {"backup": path.name, "verified": verified}


def daily(root: Path, today: date):
    from hourly_dataset import collect
    from hourly_experiment import measure

    destination = root / "research-checks.json"
    previous = read(destination, {})
    if previous.get("day") == str(today):
        return previous
    backup = restore_check(root / "backups" / f"{today}.sqlite")
    dataset = encode(collect(today))
    report = measure(dataset, sha(dataset))
    output = {"day": str(today), "restore": backup, "experiment": report}
    put(destination, output)
    return output
