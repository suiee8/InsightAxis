"""Local summary for the last completed UTC week."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from .dossiers import attribution_counts
from .learning_calibration import DAY_MS
from .store import LedgerStore


def last_week_end(now: int) -> int:
    utc = datetime.fromtimestamp(now / 1000, UTC)
    monday = utc.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=utc.weekday())
    return int(monday.timestamp() * 1000)


def weekly_learning_report(store: LedgerStore, now: int) -> None:
    end = last_week_end(now)
    start = end - 7 * DAY_MS
    existing = store.weekly_learning_report(end)
    if existing is not None:
        return
    rows = store.attribution_rows(start=start, end=end)
    store.save_weekly_learning_report(end, {
        "week_started_at": start, "week_ended_at": end, "source": "local_deterministic",
        "edge_status": "Unvalidated", "completed_loss_reviews": len(rows), "groups": attribution_counts(rows),
    })
