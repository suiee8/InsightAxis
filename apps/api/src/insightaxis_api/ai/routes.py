"""HTTP routes for AI settings, completions and saved verdicts. Mounted under /api/v1.

Writes are refused when a browser sends an Origin that is not one of IA_CORS_ORIGINS. The web app reaches these
routes through its own server (no Origin header), never directly from page script.
"""

from __future__ import annotations

import asyncio
import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from .. import wire_json
from ..ledger.dossiers import SnapshotIn
from ..market_scope import require_active_market
from ..security import require_token
from .client import ProviderError
from .limits import LimitError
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
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)


class ProviderIn(Strict):
    preset: str
    label: str | None = Field(default=None, max_length=60)
    base_url: str | None = Field(default=None, max_length=500)
    fields: dict[str, str] = Field(default_factory=dict)
    model: str = Field(default="", max_length=200)
    key: str | None = Field(default=None, max_length=4096)
    enabled: bool = True
    #: Provider limits, from the provider's own terms. Empty means no limit.
    rpm: StrictInt | None = None
    rpd: StrictInt | None = None
    tpd: StrictInt | None = None
    #: A model per task ("verdict", "chat") when it should differ from ``model``.
    task_models: dict[str, str] | None = None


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
    rpm: StrictInt | None = None
    rpd: StrictInt | None = None
    tpd: StrictInt | None = None
    task_models: dict[str, str] | None = None


class BudgetsIn(Strict):
    daily_requests: StrictInt | None = None
    daily_tokens: StrictInt | None = None


class TaskChainIn(Strict):
    #: Provider ids in order, or null to use the provider order.
    order: list[str] | None = Field(default=None, max_length=50)


class TestIn(Strict):
    #: When set, also asks a question whose answer sits in the middle of about this many tokens of text.
    context_tokens: StrictInt | None = None


class EnvImportIn(Strict):
    preset: str = Field(max_length=40)
    model: str = Field(default="", max_length=200)
    fields: dict[str, str] = Field(default_factory=dict)


class ChainIn(Strict):
    order: list[str] = Field(max_length=50)


class CompleteIn(Strict):
    messages: list[dict[str, Any]] = Field(min_length=1, max_length=MAX_MESSAGES)
    tools: list[dict[str, Any]] | None = Field(default=None, max_length=20)
    task: str = Field(default="verdict", max_length=20)


class StreamIn(Strict):
    messages: list[dict[str, Any]] = Field(min_length=1, max_length=MAX_MESSAGES)
    task: str = Field(default="chat", max_length=20)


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
async def test_provider(pid: str, svc: Svc, body: TestIn | None = None) -> dict[str, Any]:
    try:
        out = await svc.test(pid, context_tokens=body.context_tokens if body else None)
    except ConfigError as e:
        raise _bad(e) from None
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
    return await svc.complete(body.messages, body.tools, body.task)


@router.post("/ai/stream", dependencies=[Guard])
async def stream(body: StreamIn, svc: Svc) -> StreamingResponse:
    """Server-sent events: meta, delta..., done | error. The first provider that sends text is the one used."""
    if sum(len(str(m.get("content") or "")) for m in body.messages) > MAX_CHARS:
        raise HTTPException(413, "the messages are too long")

    async def events() -> Any:
        async for ev in svc.stream(body.messages, body.task):
            name = ev.pop("event")
            yield f"event: {name}\ndata: {wire_json.dumps(ev).decode()}\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"cache-control": "no-store", "x-accel-buffering": "no"},
    )


@router.get("/ai/usage")
async def usage(svc: Svc) -> dict[str, Any]:
    return svc.limiter.view(svc.store.list_providers())


@router.put("/ai/budgets", dependencies=[Guard])
async def put_budgets(body: BudgetsIn, svc: Svc) -> dict[str, Any]:
    try:
        svc.limiter.set_budgets(body.model_dump(exclude_unset=True))
    except LimitError as e:
        raise _bad(e) from None
    return svc.limiter.view(svc.store.list_providers())


@router.put("/ai/chains/{task}", dependencies=[Guard])
async def put_task_chain(task: str, body: TaskChainIn, svc: Svc) -> dict[str, Any]:
    try:
        svc.set_task_chain(task, body.order)
    except ConfigError as e:
        raise _bad(e) from None
    return svc.status()


@router.get("/ai/env")
async def env_status(svc: Svc) -> dict[str, Any]:
    """Which standard key variables are set in the API's environment. Names only."""
    return {"keys": svc.env_status()}


@router.post("/ai/env/import", status_code=201, dependencies=[Guard])
async def env_import(body: EnvImportIn, svc: Svc) -> dict[str, Any]:
    try:
        return svc.import_env(body.preset, body.model_dump(exclude={"preset"}))
    except ConfigError as e:
        raise _bad(e) from None


class VerdictIn(Strict):
    asOf: int | None = Field(None, ge=0)
    provider: dict | None = None
    attempts: list[dict] = Field(default_factory=list, max_length=100)
    fallbackReason: str | None = None
    confidence: Literal["low", "medium", "high"] | None = None
    biasLabel: str | None = None
    confidenceScore: float | None = Field(None, ge=0, le=100)
    planWinProbability: float | None = Field(None, ge=0, le=1)
    probabilityModelVersion: str | None = None
    probabilityHorizonBars: int | None = Field(None, ge=1, le=10000)
    probabilityReason: str | None = None
    confidenceFactors: list[dict] | None = None
    confidenceCaps: list[str] | None = None
    strongGate: dict | None = None
    timeframes: list[dict] | None = None
    scenarios: list[dict] | None = None
    plan: dict | None = None
    ew: list[dict] | None = None
    changeMind: list[str] | None = None
    overlay: list[dict] | None = None
    setup: str | None = None
    pattern: str | None = None
    waveType: str | None = None
    replayStats: dict | None = None
    summary: str | None = Field(None, max_length=500000)
    reasons: list[str] | None = None
    risks: list[str] | None = None
    caveats: list[str] | None = None
    flags: dict | None = None
    unavailable: list[dict] | None = None
    enginesUsed: list[dict] | None = None
    evidence: dict | None = None
    facts: list[dict] | None = None
    validation: dict | None = None
    adaptive: dict | None = None
    adaptiveCapture: dict | None = None
    id: str = Field(max_length=64)
    createdAt: int
    symbol: str = Field(max_length=64)
    venue: str = Field(max_length=32)
    timeframe: str = Field(max_length=8)
    source: Literal["engine", "model"]
    bias: Literal["long", "short", "neutral", "no_trade"]
    packetHash: str = Field(max_length=64)
    engineFingerprint: str | None = Field(default=None, pattern=r"^[0-9a-f]{16}$")
    paperReferenceFingerprint: str | None = Field(default=None, pattern=r"^[0-9a-f]{16}$")
    captureStream: Literal["live", "paper"] = "live"
    analysisSnapshot: SnapshotIn | None = None


@router.post("/verdicts", status_code=201, dependencies=[Guard])
async def save_verdict(body: VerdictIn, request: Request) -> dict[str, Any]:
    require_active_market(body.venue, body.symbol)
    v = body.model_dump(exclude_unset=True)
    if body.analysisSnapshot is not None:
        v["analysisSnapshot"] = body.analysisSnapshot.model_dump(exclude_unset=True)
    if len(wire_json.dumps(v)) > 400_000:
        raise HTTPException(413, "the verdict is too large")
    ledger = request.app.state.ledger
    ai_store = request.app.state.ai_store
    capture = v.pop("adaptiveCapture", None)
    patch = {}
    settings = request.app.state.settings
    if (
        capture
        and body.captureStream == "live"
        and settings.learning_shadow_enabled
        and settings.app_mode != "demo"
    ):
        from ..ledger.adaptive import apply_live

        patch = await asyncio.to_thread(
            apply_live, request.app.state.quant, v, capture, int(time.time() * 1000)
        )
        v.update(patch)
    v["forwardReview"] = ledger.review_context(v)
    ai_store.save_verdict(v, queue_projection=True)
    v = ai_store.get_verdict(body.id) or v
    ledger.add_verdict(v)
    ai_store.complete_ledger_projection(body.id)
    note = await ledger.enroll_paper(body.id)
    if note:
        ledger.store.update_ledger(body.id, paper_note=note)
    return {
        "id": body.id,
        "adaptivePatch": patch,
        "edgeStatus": ledger.verdict_status(v),
        "forwardReview": v.get("forwardReview"),
    }


@router.get("/verdicts")
async def list_verdicts(
    request: Request,
    symbol: str | None = None,
    venue: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict[str, Any]:
    rows = request.app.state.ai_store.list_verdicts(symbol, venue, limit)
    ledger = request.app.state.ledger
    return {"verdicts": [v | {"edgeStatus": ledger.verdict_status(v)} for v in rows]}


@router.get("/verdicts/{vid}")
async def get_verdict(vid: str, request: Request) -> dict[str, Any]:
    v = request.app.state.ai_store.get_verdict(vid)
    if v is None:
        raise HTTPException(404, "unknown verdict")
    return v | {"edgeStatus": request.app.state.ledger.verdict_status(v)}  # type: ignore[no-any-return]
