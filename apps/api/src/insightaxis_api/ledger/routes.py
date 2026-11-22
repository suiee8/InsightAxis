"""Ledger routes: list, resolve now, calibration, provider comparison."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request

from ..ai.routes import Guard
from ..security import require_token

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
