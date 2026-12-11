"""Replay runs: resolve replayed engine-only decisions, store the run, and serve its statistics. All results are
labelled "replayed" and never mixed with the live ledger."""

from __future__ import annotations

import asyncio
from collections.abc import Iterable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from ..ai.routes import Guard
from ..evidence_archive import ARCHIVE_BARS, ArchiveUnavailable
from ..feed_integrity import PRE_HOLDOUT_END_MS
from ..market_scope import require_active_market
from ..models import Symbol, Venue
from ..provenance import candles_sha256, json_sha256, record, require_code_commit, source_sha256
from ..security import require_token
from ..store import Bars
from ..timeframes import Timeframe
from .dossiers import SnapshotIn, replay_records
from .overview import summarize_evidence
from .replay import band_of, resolve_decisions, summarize_run
from .resolve import HORIZON_BARS

router = APIRouter(prefix="/api/v1/replay", dependencies=[Depends(require_token)])
MAX_DECISIONS = 12_000
ARCHIVE_FINGERPRINT = "31d9c93011551bf2"


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    side: Literal["long", "short"]
    entry: float = Field(gt=0)
    stop: float = Field(gt=0)
    target1: float = Field(gt=0)
    rr1: float
    invalidation: float | None = None


class ReplayLearningIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot: SnapshotIn
    timeframes: list[dict[str, Any]] = Field(max_length=5)
    packetHash: str = Field(pattern=r"^[0-9a-f]{64}$")
    targets: list[float] = Field(max_length=3)


class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    barT: int = Field(ge=0)
    createdAt: int = Field(ge=0)
    bias: Literal["long", "short", "neutral", "no_trade"]
    confidence: Literal["low", "medium", "high"]
    confidenceScore: float = Field(ge=0, le=100)
    setup: str = Field(max_length=60)
    pattern: str = Field(max_length=60)
    waveType: str = Field(max_length=30)
    plan: PlanIn | None = None
    learning: ReplayLearningIn | None = None


class RunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    venue: Venue
    symbol: Symbol
    timeframe: Timeframe
    fee_bps: float = Field(default=10.0, ge=0, le=500)
    slippage_bps: float = Field(default=2.0, ge=0, le=500)
    fingerprint: str = Field(pattern=r"^[0-9a-f]{16}$")
    agent_version: str = Field(max_length=20)
    decision_input_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    decision_code_commit: str | None = Field(default=None, pattern=r"^[0-9a-f]{40}$")
    pre_holdout: bool = True
    full_window: bool = False
    archive_receipt_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    higher_receipts: dict[str, str] = Field(default_factory=dict, max_length=4)
    dossiers_upload_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    decisions: list[DecisionIn] = Field(min_length=1, max_length=MAX_DECISIONS)


class StagedDecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    barT: int = Field(ge=0, lt=PRE_HOLDOUT_END_MS)
    learning: ReplayLearningIn


@router.put("/dossiers/{upload_id}", status_code=204, dependencies=[Guard])
def upload_replay_dossiers(
    request: Request, upload_id: str,
    body: Annotated[list[StagedDecisionIn], Field(min_length=1, max_length=128)],
) -> None:
    if len(upload_id) != 64 or any(c not in "0123456789abcdef" for c in upload_id):
        raise HTTPException(422, "Invalid replay dossier upload ID.")
    try:
        request.app.state.ledger.store.stage_replay_dossiers(
            upload_id, [(item.barT, item.learning.model_dump()) for item in body],
        )
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None


@router.post("/runs", status_code=201, dependencies=[Guard])
async def create_run(body: RunIn, request: Request) -> dict[str, Any]:
    require_active_market(body.venue, body.symbol)
    tf = body.timeframe
    ds = [d.model_dump() for d in body.decisions]
    for decision in ds:
        if decision["learning"] is None:
            decision.pop("learning")
    if (
        not body.pre_holdout
        or (not body.full_window and len(ds) > ARCHIVE_BARS)
        or any(d["createdAt"] >= PRE_HOLDOUT_END_MS or d["barT"] + tf.ms != d["createdAt"] for d in ds)
    ):
        raise HTTPException(422, "Decisions are outside the bounded pre-holdout replay contract.")
    if body.full_window and (
        body.fingerprint != ARCHIVE_FINGERPRINT
        or body.fee_bps != 10
        or body.slippage_bps != 2
        or not body.decision_input_sha256
        or not body.decision_code_commit
    ):
        raise HTTPException(
            422, "Full-history replay requires the fixed engine, declared costs and provenance."
        )
    revision = require_code_commit()
    limit = None if body.full_window else ARCHIVE_BARS
    try:
        b, archive_receipt_sha = await asyncio.to_thread(
            request.app.state.archive.read, body.venue, body.symbol, tf, limit
        )
    except ArchiveUnavailable as e:
        raise HTTPException(422, str(e)) from None
    if body.archive_receipt_sha256 != archive_receipt_sha:
        raise HTTPException(422, "Decision and resolution archive receipt manifests differ.")
    expected = b.ts[119:] if body.full_window else b.ts[-len(ds) :]
    if [d["barT"] for d in ds] != expected.tolist():
        raise HTTPException(422, "Decision bars do not match the bounded resolution window.")
    expected_higher = {}
    if tf is Timeframe.H4:
        # The fixed engine requests three hundred warm-up bars plus coverage for the chart.
        daily_limit = (ARCHIVE_BARS * tf.ms + Timeframe.D1.ms - 1) // Timeframe.D1.ms + 300
        try:
            _, daily_receipt = await asyncio.to_thread(
                request.app.state.archive.read,
                body.venue,
                body.symbol,
                Timeframe.D1,
                None if body.full_window else daily_limit,
            )
        except ArchiveUnavailable as e:
            raise HTTPException(422, str(e)) from None
        expected_higher["1d"] = daily_receipt
    if body.higher_receipts != expected_higher:
        raise HTTPException(422, "Higher timeframe archive receipt manifests differ.")
    store = request.app.state.ledger.store
    staged_sha = None
    if body.dossiers_upload_id:
        staged_sha = store.staged_replay_manifest(body.dossiers_upload_id, [d["barT"] for d in ds])
        if not staged_sha or any("learning" in d for d in ds):
            raise HTTPException(422, "Replay dossier upload is incomplete or does not match the decision bars.")
    try:
        out = resolve_decisions(
            ds,
            ts=b.ts,
            o=b.o,
            h=b.h,
            low=b.l,
            c=b.c,
            tf_ms=tf.ms,
            fee_bps=body.fee_bps,
            slippage_bps=body.slippage_bps,
        )
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    costs = {
        "fee_bps_per_side": body.fee_bps,
        "slippage_bps_per_side": body.slippage_bps,
        "execution": "ledger plan entry, stop-first closed-bar resolution",
        "funding": "none",
    }
    resolution_sha = candles_sha256(b)
    submitted_sha = json_sha256(ds)
    provenance = record(
        revision=revision,
        data_sha256=json_sha256([body.decision_input_sha256, submitted_sha, resolution_sha, staged_sha]
                               if staged_sha else [body.decision_input_sha256, submitted_sha, resolution_sha]),
        engine_fingerprint=body.fingerprint,
        cost_model=costs,
        code_sha256=source_sha256(
            "ledger/resolve.py",
            "ledger/replay.py",
            "ledger/replay_routes.py",
            "ledger/risk.py",
            "ledger/paper.py",
        ),
        resolution_candles_sha256=resolution_sha,
        submitted_decisions_sha256=submitted_sha,
        decision_input_sha256=body.decision_input_sha256,
        decision_code_commit=body.decision_code_commit,
        archive_receipt_sha256=archive_receipt_sha,
        higher_receipts=body.higher_receipts,
        resolution_rows=len(b),
        resolution_first_ts=int(b.ts[0]),
        resolution_last_ts=int(b.ts[-1]),
    )
    if staged_sha:
        provenance["dossiers_sha256"] = staged_sha
    summary = summarize_run(out)
    try:
        reference, _ = await asyncio.to_thread(
            request.app.state.archive.read, "binance", "BTC/USDT", Timeframe.D1, limit
        )
    except ArchiveUnavailable:
        reference = Bars.empty()
    oos = [trade for trade in out["trades"] if trade["segment"] == "out"]
    summary["stress"] = {
        f"{multiple}x": summarize_evidence(
            [
                trade
                | {
                    "net_r": trade["r_gross"] - multiple * trade["cost_r"],
                    "cost_r": multiple * trade["cost_r"],
                }
                for trade in oos
            ],
            out["split_at"],
            out["last"],
            decisions=summary["out"]["decisions"].get("decisions", 0),
            reference=reference,
        ).model_dump()
        for multiple in (1, 2, 3)
    }
    summary.update(
        {
            "label": "replayed" if body.full_window else "bounded smoke run",
            "full_window": body.full_window,
            "pre_holdout": True,
            "archive_verified": True,
            "edge_status": request.app.state.ledger.edge_status(
                {
                    "venue": body.venue,
                    "symbol": body.symbol,
                    "timeframe": tf.value,
                    "engine_fingerprint": body.fingerprint,
                }
            ),
            "engine": {"fingerprint": body.fingerprint, "agent_version": body.agent_version},
            "costs": {"fee_bps_per_side": body.fee_bps, "slippage_bps_per_side": body.slippage_bps},
            "provenance": provenance,
            "horizon_bars": HORIZON_BARS,
        }
    )
    market = {"venue": body.venue, "symbol": body.symbol, "timeframe": tf.value, "fingerprint": body.fingerprint,
              "archive_receipt_sha256": archive_receipt_sha}

    def build_staged(records: Iterable[tuple[int, dict[str, Any]]]):
        def attach():
            for decision, (timestamp, learning) in zip(ds, records, strict=True):
                if timestamp != decision["barT"]:
                    raise ValueError("Replay upload changed before it was committed.")
                yield decision | {"learning": learning}
        return replay_records(market, attach(), out["trades"], b, tf.ms)

    rid = await asyncio.to_thread(
        store.add_run,
        {
            "venue": body.venue,
            "symbol": body.symbol,
            "timeframe": tf.value,
            "fingerprint": body.fingerprint,
            "agent_version": body.agent_version,
            "fee_bps": body.fee_bps,
            "slippage_bps": body.slippage_bps,
            "first_ts": out["first"],
            "last_ts": out["last"],
            "split_ts": out["split_at"],
            "decisions": len(ds),
            "summary": summary,
        },
        out["trades"],
        learning_records=replay_records(market, ds, out["trades"], b, tf.ms),
        upload_id=body.dossiers_upload_id,
        build_learning=build_staged,
    )
    return {
        "id": rid,
        "venue": body.venue,
        "symbol": body.symbol,
        "timeframe": tf.value,
        "decisions": len(ds),
        "trades": len(out["trades"]),
        "summary": summary,
    }


@router.get("/runs")
async def list_runs(
    request: Request,
    venue: str | None = None,
    symbol: str | None = None,
    timeframe: str | None = None,
    verified: bool = False,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> dict[str, Any]:
    service = request.app.state.ledger
    if verified and venue and symbol and timeframe:
        run = service.store.pre_holdout_run(venue, symbol, timeframe, PRE_HOLDOUT_END_MS)
        runs = [run] if run else []
    else:
        runs = service.store.runs(venue, symbol, timeframe, limit)
    for run in runs:
        run["summary"]["edge_status"] = service.edge_status(run | {"engine_fingerprint": run["fingerprint"]})
    return {"runs": runs}


@router.get("/runs/{rid}")
async def get_run(
    rid: str, request: Request, trades: Annotated[int, Query(ge=0, le=2000)] = 200
) -> dict[str, Any]:
    st = request.app.state.ledger.store
    r = st.run(rid)
    if r is None:
        raise HTTPException(404, "unknown run")
    r["summary"]["edge_status"] = request.app.state.ledger.edge_status(
        r | {"engine_fingerprint": r["fingerprint"]}
    )
    return {**r, "trades_sample": st.run_trades(rid, trades)}


@router.get("/stats")
async def stats(
    request: Request,
    venue: Venue,
    symbol: Symbol,
    timeframe: Timeframe,
    setup: Annotated[str | None, Query(max_length=60)] = None,
    score: Annotated[float | None, Query(ge=0, le=100)] = None,
) -> dict[str, Any]:
    """The newest replay of this market: out-of-sample overall, for this setup and for this confidence band.
    In-sample numbers are included for comparison, never pooled."""
    service = request.app.state.ledger
    run = service.store.pre_holdout_run(venue, symbol, timeframe.value, PRE_HOLDOUT_END_MS)
    return replay_breakdown(service, run, setup, score)


def replay_breakdown(
    service: Any, r: dict[str, Any] | None, setup: str | None, score: float | None
) -> dict[str, Any]:
    if r is None:
        return {
            "available": False,
            "reason": "no replay of this market and timeframe yet",
        }
    s = r["summary"]
    band = band_of(score) if score is not None else None

    def pick(seg: str) -> dict[str, Any]:
        part = s[seg]
        return {
            "overall": part["overall"],
            "setup": part["by_setup"].get(setup) if setup else None,
            "band": part["by_band"].get(band) if band else None,
            "trades": part["trades"],
        }

    return {
        "available": True,
        "label": "replayed",
        "run_id": r["id"],
        "edge_status": service.edge_status(r | {"engine_fingerprint": r["fingerprint"]}),
        "created_at": r["created_at"],
        "fingerprint": r["fingerprint"],
        "first_ts": r["first_ts"],
        "last_ts": r["last_ts"],
        "split_ts": r["split_ts"],
        "setup": setup,
        "band": band,
        "min_samples": s["min_samples"],
        "out": pick("out"),
        "in": pick("in"),
        "costs": s.get("costs"),
    }
