"""The verdict ledger: records every verdict's plan, resolves it from later bars, and reports calibration."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Callable
from typing import Any

from ..ai.store import AiStore
from ..history import HistoryService
from ..timeframes import Timeframe
from .resolve import HORIZON_BARS, first_bar_open, resolve_plan
from .stats import calibration, comparison
from .store import LedgerStore

log = logging.getLogger("insightaxis.ledger")


def plan_fields(v: dict[str, Any]) -> dict[str, Any] | None:
    """The numbers the resolver needs, or None when the verdict has no usable plan."""
    p = v.get("plan")
    if not isinstance(p, dict):
        return None
    try:
        side = p["side"]
        entry, stop = float(p["entry"]), float(p["stop"])
        target1, rr1 = float(p["targets"][0]), float((p.get("rr") or [0])[0])
        inv = p.get("invalidation")
        inv = float(inv) if inv is not None else None
    except (KeyError, IndexError, TypeError, ValueError):
        return None
    ok = (side == "long" and stop < entry < target1) or (side == "short" and target1 < entry < stop)
    return (
        {"side": side, "entry": entry, "stop": stop, "target1": target1, "rr1": rr1, "invalidation": inv}
        if ok
        else None
    )


class LedgerService:
    def __init__(
        self, store: LedgerStore, ai_store: AiStore, history: Callable[[], HistoryService | None]
    ) -> None:
        self.store = store
        self.ai_store = ai_store
        self._history = history

    def add_verdict(self, v: dict[str, Any]) -> None:
        plan = plan_fields(v)
        prov = v.get("provider") or {}
        row: dict[str, Any] = {
            "verdict_id": v["id"],
            "created_at": int(v["createdAt"]),
            "symbol": v["symbol"],
            "venue": v["venue"],
            "timeframe": v["timeframe"],
            "bias": v["bias"],
            "confidence": v.get("confidence", "low"),
            "source": v["source"],
            "provider_label": prov.get("label"),
            "model": prov.get("model"),
            "packet_hash": v["packetHash"],
            "horizon_bars": HORIZON_BARS,
            "status": "open" if plan else "no_plan",
            "setup": v.get("setup"),
            "pattern": v.get("pattern"),
            "wave_type": v.get("waveType"),
            "confidence_score": v.get("confidenceScore"),
        }
        if plan:
            row |= plan
        self.store.add_ledger(row)

    async def resolve_open(self) -> dict[str, int]:
        """Checks every open row against the bars that closed after it. Returns counts."""
        history = self._history()
        out = {"checked": 0, "resolved": 0, "errors": 0}
        if history is None:
            return out
        for row in self.store.ledger_rows("open", limit=2000):
            try:
                tf = Timeframe(row["timeframe"])
                start = first_bar_open(row["created_at"], tf.ms)
                res = await history.get(
                    row["venue"], row["symbol"], tf, limit=row["horizon_bars"] + 5, since=start
                )
                b = res.bars
                r = resolve_plan(
                    side=row["side"],
                    entry=row["entry"],
                    stop=row["stop"],
                    target1=row["target1"],
                    invalidation=row["invalidation"],
                    created_at=row["created_at"],
                    tf_ms=tf.ms,
                    ts=b.ts,
                    o=b.o,
                    h=b.h,
                    low=b.l,
                    c=b.c,
                    horizon_bars=row["horizon_bars"],
                )
            except Exception as e:  # one bad row or provider must not stop the others
                out["errors"] += 1
                log.warning(
                    "ledger resolve failed",
                    extra={"verdict": row["verdict_id"], "error": f"{type(e).__name__}: {str(e)[:120]}"},
                )
                continue
            out["checked"] += 1
            now = int(time.time() * 1000)
            if r.outcome is None:
                self.store.update_ledger(row["verdict_id"], bars_seen=r.bars_seen, checked_at=now)
            else:
                out["resolved"] += 1
                self.store.update_ledger(
                    row["verdict_id"],
                    status="resolved",
                    outcome=r.outcome,
                    exit_price=r.exit_price,
                    exit_ts=r.exit_ts,
                    r=r.r,
                    ambiguous=int(r.ambiguous),
                    bars_seen=r.bars_seen,
                    checked_at=now,
                    resolved_at=now,
                )
        return out

    async def loop(self, interval_s: float) -> None:
        while True:
            await asyncio.sleep(interval_s)
            with contextlib.suppress(Exception):
                await self.resolve_open()

    def calibration(self) -> dict[str, Any]:
        return calibration(self.store.ledger_rows(limit=20000))

    def comparison(self) -> list[dict[str, Any]]:
        return comparison(self.store.ledger_rows(limit=20000), self.ai_store.list_verdicts(None, None, 20000))
