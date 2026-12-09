"""The verdict ledger: records every verdict's plan, resolves it from later bars, and reports calibration."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import math
import time
from collections.abc import Callable
from typing import Any

import numpy as np

from ..ai.store import AiStore
from ..history import HistoryService
from ..market_scope import active_market
from ..timeframes import Timeframe
from .edge import UNVALIDATED, ApprovedHoldout
from .paper import paper_report
from .resolve import HORIZON_BARS, first_bar_open, resolve_plan
from .risk import DAY_MS, FEE_BPS, SLIPPAGE_BPS, RiskPolicy, assess_position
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
    if not all(math.isfinite(x) and x > 0 for x in (entry, stop, target1)):
        return None
    ok = (side == "long" and stop < entry < target1) or (side == "short" and target1 < entry < stop)
    return (
        {"side": side, "entry": entry, "stop": stop, "target1": target1, "rr1": rr1, "invalidation": inv}
        if ok
        else None
    )


class LedgerService:
    def __init__(
        self,
        store: LedgerStore,
        ai_store: AiStore,
        history: Callable[[], HistoryService | None],
        holdout: ApprovedHoldout | None = None,
    ) -> None:
        self.store = store
        self.ai_store = ai_store
        self._history = history
        self.holdout = holdout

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
            "engine_fingerprint": v.get("engineFingerprint") if v["source"] == "engine" else None,
            "paper_reference_fingerprint": v.get("paperReferenceFingerprint")
            if v["source"] == "engine"
            else None,
        }
        if plan:
            row |= plan
        self.store.add_ledger(row)

    def edge_status(self, row: dict[str, Any]) -> str:
        if self.holdout is None or not self.holdout.matches(row):
            return UNVALIDATED
        return self.holdout.status(self.store.paper_positions(fingerprint=self.holdout.fingerprint))

    def verdict_status(self, verdict: dict[str, Any]) -> str:
        row = self.store.ledger_row(verdict["id"])
        return self.edge_status(row) if row else UNVALIDATED

    async def enroll_paper(self, verdict_id: str) -> str | None:
        row = self.store.ledger_row(verdict_id)
        if not row or row["status"] != "open" or not row["engine_fingerprint"]:
            return None
        if not active_market(row["venue"], row["symbol"]) or ":" in row["symbol"]:
            return "Paper enrollment is unavailable for this market."
        if self.store.paper_position(verdict_id):
            return None
        try:
            Timeframe(row["timeframe"])
        except ValueError:
            return "This timeframe is unavailable for paper resolution."
        now = int(time.time() * 1000)
        history = self._history()
        if not 0 <= now - row["created_at"] <= 60_000 or history is None:
            return "Live paper enrollment window or feed unavailable."
        fee, slip = FEE_BPS, SLIPPAGE_BPS
        approved = self.holdout
        if (
            approved
            and approved.passed
            and approved.matches(row)
            and row["created_at"] >= approved.paper_start_ms
        ):
            fee, slip = approved.fee_bps, approved.slippage_bps
        baselines = self.store.paper_baselines(row, fee, slip)
        baseline = next((r["id"] for r in baselines if r["summary"]["out"].get("paper_reference")), "")
        policy = RiskPolicy()
        try:
            async with asyncio.timeout(7):
                for _ in range(3):
                    version = self.store.paper_version()
                    positions = self.store.paper_positions(since=now - 8 * DAY_MS)
                    result = await assess_position(
                        history, row, positions, policy, now, fee_bps=fee, slippage_bps=slip
                    )
                    if self.store.paper_version() != version:
                        continue
                    if not result["available"]:
                        return str(result["reason"])
                    if self.store.add_paper_position(
                        verdict_id, baseline, result["gross_risk"], result["stop_risk"], fee, slip, version
                    ) or self.store.paper_position(verdict_id):
                        return None
        except TimeoutError:
            return "Paper risk assessment timed out."
        return "Paper portfolio changed during enrollment."

    def forward_report(self, replay_id: str | None) -> dict[str, Any] | None:
        if replay_id == "approved":
            approval = self.holdout
            if approval is None or not approval.passed:
                return None
            rows = self.store.paper_positions(fingerprint=approval.fingerprint)
            comparable = [
                r
                for r in rows
                if approval.matches(r)
                and r["created_at"] >= approval.paper_start_ms
                and r["fee_bps"] == approval.fee_bps
                and r["slippage_bps"] == approval.slippage_bps
            ]
            reference = {"n": approval.trades, "mean_r": approval.mean_r, "mean_r_95": approval.mean_r_95}
            return paper_report(comparable, None, approved_reference=reference)
        if replay_id is None:
            return paper_report(self.store.paper_positions(), None)
        run = self.store.run(replay_id)
        return paper_report(self.store.paper_positions(replay_id=replay_id), run) if run else None

    async def resolve_open(self) -> dict[str, int]:
        """Checks every open row against the bars that closed after it. Returns counts."""
        history = self._history()
        out = {"checked": 0, "resolved": 0, "errors": 0}
        if history is None:
            return out
        for row in self.store.pending_resolutions():
            if not active_market(row["venue"], row["symbol"]):
                continue
            now = int(time.time() * 1000)
            try:
                tf = Timeframe(row["timeframe"])
                start = first_bar_open(row["created_at"], tf.ms)
                res = await history.get(
                    row["venue"], row["symbol"], tf, limit=row["horizon_bars"] + 5, since=start
                )
                b = res.bars
                valid_count = len(b)
                missing = False
                paper = self.store.paper_position(row["verdict_id"])
                if paper:
                    if res.stale:
                        self.store.update_ledger(
                            row["verdict_id"],
                            checked_at=now,
                            paper_note="Paper resolution is waiting for fresh candles.",
                        )
                        out["errors"] += 1
                        continue
                    if row["venue"] != "yahoo":
                        limit = min(valid_count, row["horizon_bars"])
                        gaps = np.flatnonzero(b.ts[:limit] != start + np.arange(limit) * tf.ms)
                        if len(gaps):
                            valid_count = int(gaps[0])
                            missing = True
                r = resolve_plan(
                    side=row["side"],
                    entry=row["entry"],
                    stop=row["stop"],
                    target1=row["target1"],
                    invalidation=row["invalidation"],
                    created_at=row["created_at"],
                    tf_ms=tf.ms,
                    ts=b.ts[:valid_count],
                    o=b.o[:valid_count],
                    h=b.h[:valid_count],
                    low=b.l[:valid_count],
                    c=b.c[:valid_count],
                    horizon_bars=row["horizon_bars"],
                )
            except Exception as e:  # one bad row or provider must not stop the others
                out["errors"] += 1
                self.store.update_ledger(row["verdict_id"], checked_at=now)
                log.warning(
                    "ledger resolve failed",
                    extra={"verdict": row["verdict_id"], "error": f"{type(e).__name__}: {str(e)[:120]}"},
                )
                continue
            out["checked"] += 1
            if r.outcome is None:
                progress: dict[str, Any] = {"bars_seen": r.bars_seen, "checked_at": now}
                if paper:
                    progress["paper_note"] = (
                        "Paper resolution is waiting for complete candles." if missing else None
                    )
                self.store.update_ledger(row["verdict_id"], **progress)
                out["errors"] += int(missing)
            else:
                changed = self.store.update_ledger(
                    row["verdict_id"],
                    status="resolved",
                    paper_note=None,
                    outcome=r.outcome,
                    exit_price=r.exit_price,
                    exit_ts=r.exit_ts,
                    r=r.r,
                    ambiguous=int(r.ambiguous),
                    bars_seen=r.bars_seen,
                    checked_at=now,
                    resolved_at=now,
                )
                out["resolved"] += int(changed)
        return out

    async def loop(self, interval_s: float) -> None:
        while True:
            await asyncio.sleep(interval_s)
            with contextlib.suppress(Exception):
                await self.resolve_open()

    def calibration(self, fingerprint: str | None = None) -> dict[str, Any]:
        rows = self.store.ledger_rows(limit=20000, fingerprint=fingerprint)
        return dict(calibration(rows), fingerprint=fingerprint)

    def comparison(self) -> list[dict[str, Any]]:
        return comparison(self.store.ledger_rows(limit=20000), self.ai_store.list_verdicts(None, None, 20000))
