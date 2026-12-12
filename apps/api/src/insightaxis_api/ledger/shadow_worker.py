"""Resolve research-only positions from subsequent settled candles."""

from __future__ import annotations

import time
from collections.abc import Callable

from ..feed_integrity import HOLDOUT_END_MS, valid_ohlcv
from ..history import HistoryService
from ..store import Bars
from .dossiers import outcome
from .resolve import HORIZON_BARS, Resolution
from .shadow_policy import HORIZON, STUDY_HASH, TF, observe
from .store import LedgerStore


async def resolve_shadow(
    store: LedgerStore, history: HistoryService, clock: Callable[[], float] = time.time,
) -> None:
    now = int(clock() * 1000)
    for row in store.due_shadow(now):
        if row["protocol_sha256"] != STUDY_HASH:
            store.resolve_shadow(row["id"], 2**62, None, "retired_protocol")
            continue
        start = row["starts_at"]
        last = start + HORIZON
        settle = now + 15 * 60_000
        if start < HOLDOUT_END_MS:
            store.resolve_shadow(row["id"], 2**62, None, "sealed_window")
            continue
        # Even a two-arm abstention matures on the same horizon as an acted-on pair.
        if now < last + 15_000:
            store.resolve_shadow(row["id"], last + 15_000, None)
            continue
        decision = row["decision"]
        arms = {key: decision[key] for key in ("champion", "challenger")}
        bars = Bars.empty()
        funding = []
        if any(arms.values()):
            try:
                price = await history.get(row["venue"], row["symbol"], TF, limit=HORIZON_BARS,
                                          since=start, end=last - TF.ms)
                bars = price.bars
                if (price.stale or len(bars) != HORIZON_BARS or not valid_ohlcv(bars)
                        or any(int(stamp) != start + i * TF.ms for i, stamp in enumerate(bars.ts))):
                    store.resolve_shadow(row["id"], settle, None, "missing_closed_candles")
                    continue
            except Exception:
                store.resolve_shadow(row["id"], settle, None, "feed_unavailable")
                continue
            if ":" in row["symbol"]:
                try:
                    provider = history.providers[row["venue"]]
                    funding = await provider.paper_funding(row["symbol"], start, last)
                except Exception:
                    funding = None
                if funding is None and now < last + 12 * 3_600_000:
                    store.resolve_shadow(row["id"], settle, None, "waiting_for_funding")
                    continue
        result = {key: observe(plan, bars, start, funding=funding) for key, plan in arms.items()}
        if any(value is None for value in result.values()):
            store.resolve_shadow(row["id"], settle, None, "unresolved")
            continue
        winner = result["champion"]
        observed = None
        if winner and winner["acted"]:
            plan = arms["champion"] | {"entry": winner["entry"], "created_at": row["seen_at"]}
            r = Resolution(winner["exit"], winner["exit_price"], winner["exit_at"] - TF.ms, winner["gross_r"],
                           winner["ambiguous"], winner["bars_held"])
            observed = outcome(plan, bars, r, TF.ms) | {
                "funding_r": winner["funding_r"], "net_r": winner["net_r"], "label_available_at": max(last, now),
                "observation_ended_at": last,
            }
            if winner["funding_r"] is None or not row["eligible"]:
                observed["data_quality"] = "incomplete_funding" if winner["funding_r"] is None else "late_shadow"
        store.resolve_shadow(row["id"], 0, result, outcome=observed, settled_at=now)
