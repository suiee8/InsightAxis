"""Durable status for a specific four-market candle and its later settlement."""

from __future__ import annotations

from typing import Any

from ..market_scope import MARKETS
from .shadow_policy import ADMISSION_MS, HORIZON, TF
from .store import LedgerStore


def cycle_snapshot(store: LedgerStore, study: str | None, close: int, now: int) -> dict[str, Any]:
    rows = {row["symbol"]: row for row in store.shadow_cycle(study, close - TF.ms)} if study else {}
    markets = []
    for market in MARKETS:
        row = rows.get(market["symbol"], {})
        decision = row.get("decision") or {}
        state = ("settled" if row.get("result") else row.get("detail") or
                 ("awaiting_settlement" if decision else "missed_deadline" if now > close + ADMISSION_MS else "waiting"))
        markets.append({
            "symbol": market["symbol"], "state": state, "captured_at": row.get("seen_at"),
            "on_time": decision.get("quality") == "on_time" if decision else None,
            "earliest_settlement_at": row["starts_at"] + HORIZON + 15_000 if row.get("starts_at") is not None else None,
            "settled_at": row.get("settled_at"), "result": row.get("result"),
        })
    return {"study_id": study, "close_at": close, "deadline_at": close + ADMISSION_MS,
            "next_close_at": (now // TF.ms + 1) * TF.ms, "markets": markets}


def check_followed_cycles(store: LedgerStore, now: int) -> None:
    for watch in store.followed_shadow_cycles(active_only=True):
        close = watch["close_at"]
        if now < close:
            continue
        status = cycle_snapshot(store, watch["study"], close, now)
        markets = status["markets"]
        timely = sum(market["on_time"] is True for market in markets)
        captured = sum(market["captured_at"] is not None for market in markets)
        settled = sum(market["result"] is not None for market in markets)
        if settled == len(markets):
            phase = "settled_on_time" if timely == len(markets) else "settled_with_late_captures"
        elif now >= close + TF.ms + 15_000 and captured < len(markets) and settled == captured:
            phase = "closed_with_missed_captures"
        elif timely == len(markets):
            phase = "awaiting_settlement"
        elif now > status["deadline_at"]:
            phase = "missed_admission"
        else:
            phase = "capturing"
        if phase != watch["status"]:
            complete = phase.startswith("settled") or phase == "closed_with_missed_captures"
            store.update_followed_cycle(watch, now, {
                "close_at": close, "status": phase, "on_time": timely, "captured": captured, "settled": settled,
            }, complete)
