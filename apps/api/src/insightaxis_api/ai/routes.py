"""HTTP routes for AI settings, completions and saved verdicts. Mounted under /api/v1.

Writes are refused when a browser sends an Origin that is not one of IA_CORS_ORIGINS. The web app reaches these
routes through its own server (no Origin header), never directly from page script.
"""

from __future__ import annotations

from typing import Annotated, Any

import orjson
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from ..security import require_token
from .client import ProviderError
from .presets import PRESETS
from .service import AiService, ConfigError

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])

MAX_MESSAGES = 40
MAX_CHARS = 300_000


def _svc(request: Request) -> AiService:
    return request.app.state.ai  # type: ignore[no-any-return]


Svc = Annotated[AiService, Depends(_svc)]


def same_site_only(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin is not None and origin not in request.app.state.settings.cors_origins:
        raise HTTPException(403, "this origin may not change AI settings")


Guard = Depends(same_site_only)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProviderIn(Strict):
    preset: str
    label: str | None = Field(default=None, max_length=60)
    base_url: str | None = Field(default=None, max_length=500)
    fields: dict[str, str] = Field(default_factory=dict)
    model: str = Field(default="", max_length=200)
    key: str | None = Field(default=None, max_length=4096)
    enabled: bool = True


class ProviderPatch(Strict):
    label: str | None = Field(default=None, max_length=60)
    base_url: str | None = Field(default=None, max_length=500)
    fields: dict[str, str] | None = None
    model: str | None = Field(default=None, max_length=200)
    #: Write-only. Omit to keep the saved key.
    key: str | None = Field(default=None, max_length=4096)
    clear_key: bool = False
    enabled: bool | None = None
    tool_calling_enabled: bool | None = None


class ChainIn(Strict):
    order: list[str] = Field(max_length=50)


class CompleteIn(Strict):
    messages: list[dict[str, Any]] = Field(min_length=1, max_length=MAX_MESSAGES)
    tools: list[dict[str, Any]] | None = Field(default=None, max_length=20)


def _bad(e: Exception, code: int = 422) -> HTTPException:
    return HTTPException(code, str(e))


@router.get("/ai/presets")
async def presets() -> dict[str, Any]:
    return {"presets": [p.public() for p in PRESETS]}


@router.get("/ai/providers")
async def providers(svc: Svc) -> dict[str, Any]:
    return {"providers": svc.providers()}


@router.get("/ai/status")
async def status(svc: Svc) -> dict[str, Any]:
    return svc.status()


@router.post("/ai/providers", status_code=201, dependencies=[Guard])
async def create_provider(body: ProviderIn, svc: Svc) -> dict[str, Any]:
    try:
        return svc.create(body.model_dump())
    except ConfigError as e:
        raise _bad(e) from None


@router.patch("/ai/providers/{pid}", dependencies=[Guard])
async def patch_provider(pid: str, body: ProviderPatch, svc: Svc) -> dict[str, Any]:
    try:
        out = svc.update(pid, body.model_dump(exclude_unset=True))
    except ConfigError as e:
        raise _bad(e) from None
    if out is None:
        raise HTTPException(404, "unknown provider")
    return out


@router.delete("/ai/providers/{pid}", status_code=204, dependencies=[Guard])
async def delete_provider(pid: str, svc: Svc) -> None:
    if not svc.delete(pid):
        raise HTTPException(404, "unknown provider")


@router.post("/ai/providers/{pid}/test", dependencies=[Guard])
async def test_provider(pid: str, svc: Svc) -> dict[str, Any]:
    out = await svc.test(pid)
    if out is None:
        raise HTTPException(404, "unknown provider")
    return out


@router.get("/ai/providers/{pid}/models")
async def provider_models(pid: str, svc: Svc) -> dict[str, Any]:
    try:
        return {"models": await svc.models(pid)}
    except ConfigError as e:
        raise HTTPException(404, str(e)) from None
    except ProviderError as e:
        raise HTTPException(502, str(e)) from None


@router.put("/ai/chain", dependencies=[Guard])
async def put_chain(body: ChainIn, svc: Svc) -> dict[str, Any]:
    try:
        svc.set_chain(body.order)
    except ConfigError as e:
        raise _bad(e) from None
    return {"providers": svc.providers()}


@router.post("/ai/complete", dependencies=[Guard])
async def complete(body: CompleteIn, svc: Svc) -> dict[str, Any]:
    if sum(len(str(m.get("content") or "")) for m in body.messages) > MAX_CHARS:
        raise HTTPException(413, "the messages are too long")
    return await svc.complete(body.messages, body.tools)


class VerdictIn(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str = Field(max_length=64)
    createdAt: int
    symbol: str = Field(max_length=64)
    venue: str = Field(max_length=32)
    timeframe: str = Field(max_length=8)
    source: str
    bias: str
    packetHash: str = Field(max_length=64)


@router.post("/verdicts", status_code=201, dependencies=[Guard])
async def save_verdict(body: VerdictIn, request: Request) -> dict[str, str]:
    v = body.model_dump()
    if len(orjson.dumps(v)) > 400_000:
        raise HTTPException(413, "the verdict is too large")
    request.app.state.ai_store.save_verdict(v)
    request.app.state.ledger.add_verdict(v)
    return {"id": body.id}


@router.get("/verdicts")
async def list_verdicts(
    request: Request,
    symbol: str | None = None,
    venue: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict[str, Any]:
    return {"verdicts": request.app.state.ai_store.list_verdicts(symbol, venue, limit)}


@router.get("/verdicts/{vid}")
async def get_verdict(vid: str, request: Request) -> dict[str, Any]:
    v = request.app.state.ai_store.get_verdict(vid)
    if v is None:
        raise HTTPException(404, "unknown verdict")
    return v  # type: ignore[no-any-return]
