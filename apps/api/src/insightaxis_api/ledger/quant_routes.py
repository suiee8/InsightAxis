"""Authenticated research capture and read-only chart evidence."""

import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..ai.routes import Guard
from ..feed_integrity import HOLDOUT_END_MS
from ..market_scope import require_active_market
from ..security import require_token
from ..timeframes import Timeframe
from .quant_research import research_summary
from .quant_studies import INTERVALS

router = APIRouter(prefix="/api/v1/learning/quant", dependencies=[Depends(require_token)])
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    side: Literal["long", "short"]
    entry: float = Field(gt=0)
    stop: float = Field(gt=0)
    target1: float = Field(gt=0)
    rr1: float = Field(gt=0)
    invalidation: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def check_geometry(self):
        if not (self.stop < self.entry < self.target1 if self.side == "long" else self.target1 < self.entry < self.stop):
            raise ValueError("Entry must lie between stop and target.")
        return self


class Capture(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    as_of: int = Field(ge=HOLDOUT_END_MS)
    first_at: int = Field(ge=HOLDOUT_END_MS)
    packet_hash: Digest
    inputs_hashes: list[Digest] = Field(max_length=12)
    confidence: float = Field(ge=0, le=1)
    volatility: float | None = Field(ge=0, le=1)
    trend: Literal[-1, 0, 1]
    market_return: float
    volume_ratio: float = Field(ge=0, le=20.000001)
    champion: Candidate | None
    candidates: list[Candidate] = Field(max_length=6)
    context: dict[str, float | str | None] = Field(max_length=10)

    @model_validator(mode="after")
    def check_capture(self):
        if self.first_at > self.as_of or (self.candidates and (not self.champion or self.volatility is None)):
            raise ValueError("Invalid capture window or missing reference plan.")
        if self.champion and any((candidate.entry, candidate.side) != (self.champion.entry, self.champion.side)
                                 for candidate in self.candidates):
            raise ValueError("Paper setup must keep the reference entry and side.")
        return self


class Claim(BaseModel):
    engine: str = Field(pattern=r"^[0-9a-f]{16}$")


class Finish(BaseModel):
    lease: str = Field(pattern=r"^[0-9a-f]{32}$")
    capture: Capture | None


@router.post("/claim", dependencies=[Guard])
def claim(body: Claim, request: Request) -> dict | None:
    settings = request.app.state.settings
    if not settings.learning_shadow_enabled or settings.app_mode == "demo":
        return None
    return request.app.state.quant.claim(body.engine, int(time.time() * 1000))


@router.post("/finish", dependencies=[Guard])
def finish(body: Finish, request: Request) -> dict:
    ok = request.app.state.quant.finish(body.lease, body.capture.model_dump() if body.capture else None,
                                        int(time.time() * 1000))
    return {"recorded": ok}


@router.get("")
def summary(request: Request) -> dict:
    return {"studies": request.app.state.quant.summary()}


@router.get("/research")
def research(request: Request) -> dict:
    settings = request.app.state.settings
    root = settings.quant_research_dir or settings.data_dir / "quant-research"
    return research_summary(root)


@router.get("/assessment")
def assessment(request: Request, symbol: str, timeframe: Timeframe,
               as_of: Annotated[int, Query(ge=HOLDOUT_END_MS)], venue: str = "binance") -> dict:
    require_active_market(venue, symbol)
    if timeframe not in INTERVALS:
        return {"status": "timeframe_unavailable"}
    if as_of % timeframe.ms:
        raise HTTPException(422, "Assessment requires an exchange candle boundary.")
    return request.app.state.quant.assessment(symbol, timeframe, as_of)
