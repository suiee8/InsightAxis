"""Ledger routes: list, resolve now, calibration, provider comparison."""

from __future__ import annotations

import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..ai.routes import Guard
from ..security import require_token
from .risk import DAY_MS, RiskPolicy, assess_position

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])


@router.get("/ledger")
async def ledger(
    request: Request,
    status: Annotated[Literal["open", "resolved", "no_plan"] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> dict[str, Any]:
    return {"rows": request.app.state.ledger.store.ledger_rows(status, limit)}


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
    return await assess_position(
        request.app.state.history, row, store.paper_positions(since=now - 8 * DAY_MS), policy, now
    )
