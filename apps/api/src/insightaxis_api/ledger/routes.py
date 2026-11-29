"""Ledger routes: list, resolve now, calibration, provider comparison."""

from __future__ import annotations

import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..ai.routes import Guard
from ..models import Symbol, Venue
from ..security import require_token
from ..timeframes import Timeframe
from .overview import EvidenceOverview, evidence_overview
from .risk import DAY_MS, FEE_BPS, SLIPPAGE_BPS, RiskPolicy, assess_position

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])


@router.get("/evidence/stats")
def evidence_stats(request: Request, venue: Venue, symbol: Symbol, timeframe: Timeframe) -> EvidenceOverview:
    return evidence_overview(
        request.app.state.ledger.store, venue, symbol, timeframe.value, int(time.time() * 1000)
    )


@router.get("/ledger")
async def ledger(
    request: Request,
    status: Annotated[Literal["open", "resolved", "no_plan"] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> dict[str, Any]:
    service = request.app.state.ledger
    rows = service.store.ledger_rows(status, limit)
    return {"rows": [row | {"edge_status": service.edge_status(row)} for row in rows]}


@router.post("/ledger/resolve", dependencies=[Guard])
async def resolve_now(request: Request) -> dict[str, int]:
    return await request.app.state.ledger.resolve_open()  # type: ignore[no-any-return]


@router.get("/ledger/calibration")
async def calibration(request: Request) -> dict[str, Any]:
    return request.app.state.ledger.calibration()  # type: ignore[no-any-return]


@router.get("/ledger/comparison")
async def comparison(request: Request) -> dict[str, Any]:
    return {"min_samples": 30, "rows": request.app.state.ledger.comparison()}


@router.get("/ledger/breakdown")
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


@router.get("/ledger/run-provenance/{run_id}")
async def run_provenance(run_id: str, request: Request) -> dict[str, Any]:
    record = request.app.state.ledger.store.run_provenance(run_id)
    if record is None:
        raise HTTPException(404, "No provenance recorded for this run.")
    return record
