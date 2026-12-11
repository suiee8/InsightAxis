"""Ledger routes: list, resolve now, calibration, provider comparison."""

from __future__ import annotations

import time
from datetime import date
from typing import Annotated, Any, Literal

import duckdb
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..ai.routes import Guard
from ..evidence_archive import ARCHIVE_START, MARKETS, ArchiveUnavailable
from ..market_scope import active_market, require_active_market
from ..models import Symbol, Venue
from ..security import require_token
from ..timeframes import Timeframe
from .dossiers import attribution_counts
from .overview import EvidenceOverview, PaperTracking, PooledScope, evidence_overview, paper_tracking
from .replay_routes import replay_breakdown
from .risk import DAY_MS, FEE_BPS, SLIPPAGE_BPS, RiskPolicy, assess_position

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])


@router.get("/learning/attribution")
def learning_attribution(request: Request) -> dict[str, Any]:
    return {"edge_status": "Unvalidated", "groups": attribution_counts(request.app.state.ledger.store.attribution_rows())}


@router.get("/learning/verdicts/{verdict_id}")
def learning_verdict(verdict_id: str, request: Request, summary: bool = False) -> dict[str, Any]:
    store = request.app.state.ledger.store
    record = store.learning_record(verdict_id)
    if record is None:
        raise HTTPException(404, "No dossier is available for this analysis.")
    return {key: record[key] for key in ("thesis", "outcome", "review")} if summary else record


@router.get("/evidence/stats")
def evidence_stats(request: Request, venue: Venue, symbol: Symbol, timeframe: Timeframe) -> EvidenceOverview:
    return evidence_overview(
        request.app.state.ledger.store,
        request.app.state.store,
        venue,
        symbol,
        timeframe.value,
        int(time.time() * 1000),
    )


@router.get("/evidence/stats/pool")
def evidence_pool(request: Request, timeframe: Literal["4h", "1d"]) -> PooledScope:
    value = request.app.state.ledger.store.replay_pool(timeframe)
    if value is None:
        raise HTTPException(404, "Pool is available after all matching full-window scopes complete.")
    return PooledScope.model_validate(value)


class ArchiveCoverage(BaseModel):
    market: str
    symbol: str
    timeframe: str
    first: date
    end: date
    receipts: int
    checksum_verified: int
    flagged: int


class ArchiveHealth(BaseModel):
    status: Literal["available", "unavailable"]
    end_exclusive: date
    start_inclusive: date = ARCHIVE_START
    detail: str | None = None
    replay_symbols: list[str] = Field(default_factory=list)
    series: list[ArchiveCoverage] = Field(default_factory=list)


@router.get("/evidence/health")
def archive_health(request: Request) -> ArchiveHealth:
    archive = request.app.state.archive
    try:
        series = archive.inventory()
    except ArchiveUnavailable as exc:
        return ArchiveHealth(status="unavailable", end_exclusive=archive.end, detail=str(exc))
    except duckdb.Error:
        return ArchiveHealth(
            status="unavailable", end_exclusive=archive.end, detail="Archive receipts could not be read."
        )
    available = {(row["market"], row["symbol"]) for row in series if row["timeframe"] in {"4h", "1d"}}
    symbols = [
        symbol
        for symbol in MARKETS
        if active_market("binance", symbol)
        and ("um" if ":" in symbol else "spot", symbol.split(":")[0].replace("/", "")) in available
    ]
    series = [row for row in series if any(
        ("um" if ":" in symbol else "spot", symbol.split(":")[0].replace("/", ""))
        == (row["market"], row["symbol"]) for symbol in symbols
    )]
    return ArchiveHealth(status="available", end_exclusive=archive.end, series=series, replay_symbols=symbols)


class PaperWatchIn(BaseModel):
    venue: Venue
    symbol: Symbol
    timeframe: Timeframe
    enabled: bool


class PaperWatchFinish(BaseModel):
    lease_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    bar: int
    verdict_id: str | None = Field(default=None, max_length=64)
    error: str | None = Field(default=None, max_length=240)


@router.post("/evidence/paper/watch", dependencies=[Guard])
def set_paper_watch(body: PaperWatchIn, request: Request) -> PaperTracking:
    require_active_market(body.venue, body.symbol)
    if body.enabled and ":" in body.symbol:
        raise HTTPException(422, "Paper tracking requires a spot instrument.")
    provider = request.app.state.providers.get(body.venue)
    if body.enabled and (provider is None or provider.session_factor(body.symbol) != 1):
        raise HTTPException(422, "Choose an enabled, continuously traded market.")
    store = request.app.state.ledger.store
    market = body.venue, body.symbol, body.timeframe.value
    now = int(time.time() * 1000)
    try:
        store.set_paper_watch(market, body.enabled, now)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return paper_tracking(store, market, now)


@router.post("/evidence/paper/claim", dependencies=[Guard])
def claim_paper_watch(request: Request) -> dict[str, Any] | None:
    return request.app.state.ledger.store.claim_paper_watch(int(time.time() * 1000))  # type: ignore[no-any-return]


@router.post("/evidence/paper/finish", dependencies=[Guard])
def finish_paper_watch(body: PaperWatchFinish, request: Request) -> dict[str, bool]:
    if (body.verdict_id is None) == (body.error is None):
        raise HTTPException(422, "Supply exactly one verdict receipt or error.")
    store = request.app.state.ledger.store
    if not store.finish_paper_watch(
        body.lease_id, body.bar, body.verdict_id, body.error, request.app.state.store
    ):
        raise HTTPException(409, "The observation claim is no longer current or the verdict was unavailable.")
    return {"saved": True}


@router.get("/ledger")
async def ledger(
    request: Request,
    status: Annotated[Literal["open", "resolved", "no_plan"] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> dict[str, Any]:
    service = request.app.state.ledger
    rows = service.store.ledger_rows(status, limit)
    annotations = service.store.collection_annotations()
    return {
        "rows": [
            row | {"edge_status": service.edge_status(row), "annotation": annotations.get(row["verdict_id"])}
            for row in rows
        ]
    }


class CollectionAnnotation(BaseModel):
    tags: list[Annotated[str, Field(max_length=32)]] = Field(max_length=12)
    notes: str = Field(max_length=4000)


@router.put("/ledger/{verdict_id}/annotation", dependencies=[Guard])
def annotate_verdict(verdict_id: str, body: CollectionAnnotation, request: Request) -> CollectionAnnotation:
    tags = list(dict.fromkeys(tag.strip() for tag in body.tags if tag.strip()))
    if not request.app.state.ledger.store.annotate_verdict(verdict_id, tags, body.notes):
        raise HTTPException(404, "Unknown verdict.")
    return CollectionAnnotation(tags=tags, notes=body.notes)


@router.get("/evidence/live-venues")
def live_venues(request: Request) -> dict[str, list[str]]:
    return {"venues": sorted(request.app.state.providers)}


@router.post("/ledger/resolve", dependencies=[Guard])
async def resolve_now(request: Request) -> dict[str, int]:
    return await request.app.state.ledger.resolve_open()  # type: ignore[no-any-return]


@router.get("/ledger/calibration")
@router.get("/evidence/stats/calibration")
async def calibration(
    request: Request, fingerprint: Annotated[str | None, Query(pattern=r"^[a-f0-9]{16}$")] = None
) -> dict[str, Any]:
    return request.app.state.ledger.calibration(fingerprint)  # type: ignore[no-any-return]


@router.get("/ledger/comparison")
@router.get("/evidence/stats/comparison")
async def comparison(request: Request) -> dict[str, Any]:
    return {"min_samples": 30, "rows": request.app.state.ledger.comparison()}


@router.get("/ledger/breakdown")
@router.get("/evidence/stats/breakdown")
async def ledger_breakdown(
    request: Request, by: Annotated[str, Query(max_length=20)] = "setup"
) -> dict[str, Any]:
    from .stats import breakdown

    try:
        return breakdown(request.app.state.ledger.store.ledger_rows(limit=20000), by)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.post("/ledger/{verdict_id}/risk", dependencies=[Guard])
async def position_risk(verdict_id: str, policy: RiskPolicy, request: Request) -> dict[str, Any]:
    store = request.app.state.ledger.store
    row = store.ledger_row(verdict_id)
    if row is None or row["status"] == "no_plan":
        raise HTTPException(404, "No saved plan for this verdict.")
    if row["status"] != "open":
        return {"available": False, "reason": "This paper plan has already resolved."}
    now = int(time.time() * 1000)
    paper = store.paper_position(verdict_id) or {}
    return await assess_position(
        request.app.state.history,
        row,
        store.paper_positions(since=now - 8 * DAY_MS),
        policy,
        now,
        fee_bps=paper.get("fee_bps", FEE_BPS),
        slippage_bps=paper.get("slippage_bps", SLIPPAGE_BPS),
    )


@router.get("/ledger/paper")
@router.get("/evidence/stats/paper")
async def forward_paper(
    request: Request, replay_id: Annotated[str | None, Query(max_length=32)] = None
) -> dict[str, Any]:
    service = request.app.state.ledger
    report = service.forward_report(replay_id)
    if report is None:
        raise HTTPException(404, "No matching paper replay reference.")
    options = [
        {"id": r["id"], "label": f"{r['symbol']} · {r['venue']} · {r['timeframe']}"}
        for r in service.store.paper_replays()
    ]
    if service.holdout and service.holdout.passed:
        options.insert(0, {"id": "approved", "label": "Approved holdout"})
    return {**report, "references": options}


@router.get("/evidence/stats/replay-breakdown")
async def evidence_replay_breakdown(
    request: Request,
    venue: Venue,
    symbol: Symbol,
    timeframe: Timeframe,
    setup: Annotated[str | None, Query(max_length=60)] = None,
    score: Annotated[float | None, Query(ge=0, le=100)] = None,
) -> dict[str, Any]:
    from ..feed_integrity import PRE_HOLDOUT_END_MS

    service = request.app.state.ledger
    run = service.store.pre_holdout_run(venue, symbol, timeframe.value, PRE_HOLDOUT_END_MS)
    return replay_breakdown(service, run, setup, score)


@router.get("/ledger/run-provenance/{run_id}")
async def run_provenance(run_id: str, request: Request) -> dict[str, Any]:
    record = request.app.state.ledger.store.run_provenance(run_id)
    if record is None:
        raise HTTPException(404, "No provenance recorded for this run.")
    return record
