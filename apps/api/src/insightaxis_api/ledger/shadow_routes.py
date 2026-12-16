"""Internal paper worker, read-only evidence surface, and explicit local promotion."""

from __future__ import annotations

import re
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from insightaxis_api import record_json

from ..ai.routes import Guard
from ..feed_integrity import HOLDOUT_END_MS
from ..market_scope import MARKETS
from ..provenance import json_sha256
from ..security import require_token
from ..timeframes import Timeframe, last_closed_open
from .dossiers import SnapshotIn, dossier
from .learning_calibration import score_candidate
from .service import plan_fields
from .shadow_cycles import cycle_snapshot
from .shadow_governance import evidence, promote
from .shadow_policy import ADMISSION_MS, STUDY, STUDY_HASH, TF, compare_plans, policies

router = APIRouter(prefix="/api/v1/learning/shadow", dependencies=[Depends(require_token)])


class ClaimIn(BaseModel, extra="forbid", strict=True, allow_inf_nan=False):
    engine: str = Field(pattern=r"^[0-9a-f]{16}$")


class ShadowVerdict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    asOf: int = Field(ge=HOLDOUT_END_MS)
    plan: dict[str, Any] | None
    setup: str = Field(max_length=60)
    confidenceScore: float = Field(ge=0, le=100)
    packetHash: str = Field(pattern=r"^[0-9a-f]{64}$")
    analysisSnapshot: SnapshotIn
    planWinProbability: float | None = Field(default=None, ge=0, le=1)


class FinishIn(BaseModel, extra="forbid", strict=True, allow_inf_nan=False):
    id: str = Field(pattern=r"^[0-9a-f]{64}$")
    lease: str = Field(pattern=r"^[0-9a-f]{32}$")
    verdict: ShadowVerdict | None


def causal_input(item: dict[str, Any], close: int) -> bool:
    try:
        return (type(item["first"]) is int and type(item["last"]) is int
                and HOLDOUT_END_MS <= item["first"] <= item["last"]
                and item["last"] + Timeframe(item["timeframe"]).ms <= close
                and isinstance(item["sha256"], str) and bool(re.fullmatch(r"[0-9a-f]{64}", item["sha256"])))
    except (KeyError, TypeError, ValueError):
        return False


class CalibratedStudyIn(ClaimIn):
    trials: dict[str, str] = Field(min_length=4, max_length=4)


def study_manifest(engine: str, calibration: dict[str, Any] | None = None) -> dict[str, Any]:
    manifest = {"engine": engine, "protocol_sha256": STUDY_HASH, "policies": policies(engine, calibration),
                "protocol": STUDY}
    if calibration:
        manifest["calibration"] = calibration
    return manifest | {"id": json_sha256(manifest)}


@router.get("")
def paper_evidence(request: Request) -> dict[str, Any]:
    return evidence(request.app.state.ledger.store)


@router.get("/cycle")
def paper_cycle(
    request: Request, close_at: int | None = Query(default=None, ge=HOLDOUT_END_MS),
    study_id: str | None = Query(default=None, pattern=r"^[0-9a-f]{64}$"),
) -> dict[str, Any]:
    store = request.app.state.ledger.store
    now = int(time.time() * 1000)
    last_close = (now // TF.ms) * TF.ms
    close = last_close if close_at is None else close_at
    if close % TF.ms != 0:
        raise HTTPException(422, "Choose an exact four-hour UTC candle close.")
    latest = store.shadow_study()
    study = study_id or (latest["id"] if latest else None)
    return cycle_snapshot(store, study, close, now) | {"followed": store.followed_shadow_cycles()}


@router.post("/cycle/watch", status_code=202, dependencies=[Guard])
def watch_next_cycle(request: Request) -> dict[str, Any]:
    store = request.app.state.ledger.store
    study = store.shadow_study()
    if not request.app.state.settings.learning_shadow_enabled or not study or store.shadow_health()["capture_paused"]:
        raise HTTPException(409, "The paper worker is not currently available.")
    now = int(time.time() * 1000)
    close = (now // TF.ms + 1) * TF.ms
    store.follow_shadow_cycle(study["id"], close, now)
    return cycle_snapshot(store, study["id"], close, now)


@router.post("/promote", dependencies=[Guard])
def paper_promote(request: Request) -> dict[str, Any]:
    ok, message = promote(request.app.state.ledger.store, request.app.state.settings.data_dir, int(time.time() * 1000))
    if not ok:
        raise HTTPException(409, message)
    return {"paper_promoted": True, "message": message}


@router.post("/study", dependencies=[Guard])
def register_study(body: CalibratedStudyIn, request: Request) -> dict[str, Any]:
    market_venues = {m["symbol"]: m["venue"] for m in MARKETS}
    if set(body.trials) != set(market_venues):
        raise HTTPException(422, "Supply a completed calibration trial for each active market.")
    store = request.app.state.ledger.store
    now = int(time.time() * 1000)
    calibration = {}
    for symbol, id_ in body.trials.items():
        found = store.learning_trial(id_)
        if not found or not found[1] or found[1].get("status") != "offline_only":
            raise HTTPException(422, "Every trial needs a completed offline model.")
        spec, model = found
        if (spec["symbol"] != symbol or spec["venue"] != market_venues[symbol] or spec["timeframe"] != TF.value
                or spec["engine_fingerprint"] != body.engine or spec["validation_end"] >= now):
            raise HTTPException(422, "All trials must match the engine and paper timeframe and end before registration.")
        calibration[symbol] = {"trial": id_, "model_sha256": json_sha256(model["model"]),
                               "validation_end": spec["validation_end"]}
    study = study_manifest(body.engine, calibration)
    try:
        store.register_shadow_study(study, now)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None
    return {"id": study["id"], "policies": study["policies"], "mode": "paper"}


@router.post("/claim", dependencies=[Guard])
def claim(body: ClaimIn, request: Request) -> dict[str, Any] | None:
    if not request.app.state.settings.learning_shadow_enabled:
        return None
    now = int(time.time() * 1000)
    store = request.app.state.ledger.store
    if store.shadow_health()["capture_paused"]:
        return None
    existing = store.shadow_study(body.engine)
    if existing and existing["promotion"] and existing["manifest"].get("protocol_sha256") != STUDY_HASH:
        return None
    study = (existing["manifest"] if existing and existing["manifest"].get("protocol_sha256") == STUDY_HASH
             else study_manifest(body.engine))
    active = [market for market in MARKETS if market["venue"] in request.app.state.providers]
    return store.claim_shadow(study, active, last_closed_open(TF, now, 15_000), now)


@router.post("/finish", dependencies=[Guard])
def finish(body: FinishIn, request: Request) -> dict[str, bool]:
    store = request.app.state.ledger.store
    now = int(time.time() * 1000)
    row = store.shadow_claim(body.id, body.lease, now)
    if row is None:
        raise HTTPException(409, "The paper observation lease is no longer active.")
    verdict = body.verdict
    if verdict is None or verdict.asOf != row["bar_at"]:
        store.fail_shadow(row, now, now <= row["bar_at"] + TF.ms + ADMISSION_MS)
        return {"recorded": False}
    snapshot = verdict.analysisSnapshot
    inputs = snapshot.inputs or []
    close = verdict.asOf + TF.ms
    chart = next((item for item in inputs if item.get("timeframe") == TF.value), {})
    count = chart.get("count")
    if (type(count) is not int or count < 120 or chart.get("last") != verdict.asOf
            or any(not causal_input(item, close) for item in inputs if item.get("count"))):
        store.fail_shadow(row, now, now <= close + ADMISSION_MS)
        raise HTTPException(422, "The candle receipt is outside the forward paper window.")
    plan = plan_fields(verdict.model_dump())
    if plan and (not all(item is None or isinstance(item, str) or abs(item) < float("inf") for item in plan.values())
                 or snapshot.lastClosedPrice != plan["entry"]):
        store.fail_shadow(row, now, now <= close + ADMISSION_MS)
        raise HTTPException(422, "The paper plan must use finite prices and the recorded decision close.")
    manifest = record_json.loads(row["manifest"])
    promotion = record_json.loads(row["promotion"]) if row["promotion"] else None
    receipt = dossier(verdict.model_dump() | {
        "id": row["id"], "createdAt": now, "symbol": row["symbol"], "venue": row["venue"], "timeframe": TF.value,
        "engineFingerprint": row["engine"], "source": "engine",
    }, "paper", plan)
    receipt["provenance"] = {"shadow_study": row["study"]}
    decision = compare_plans(plan, {"regime": snapshot.regime}) | {
        "engine": row["engine"], "packet_sha256": verdict.packetHash, "inputs_sha256": json_sha256(inputs),
        "quality": "on_time" if close <= now <= close + ADMISSION_MS else "late",
        "confidence": verdict.confidenceScore / 100, "atr_percentile": snapshot.volatilityPercentile,
        "probability": verdict.planWinProbability, "setup": verdict.setup,
        "active_paper_policy": promotion["candidate"] if promotion else manifest["policies"]["champion"],
    }
    calibrated = (manifest.get("calibration") or {}).get(row["symbol"])
    if calibrated:
        model = store.learning_trial(calibrated["trial"])
        if model and model[1] and close > calibrated["validation_end"] and json_sha256(model[1]["model"]) == calibrated["model_sha256"]:
            score = score_candidate(model[1]["model"], receipt)
            decision["challenger"] = plan if score["action"] == "paper" else None
            decision["reason"] = score.get("reason")
            decision["probability"] = score.get("target_probability")
            decision["candidate_score"] = score
        else:
            decision.update(challenger=None, reason="calibration_unavailable", probability=None)
    recorded = store.finish_shadow(row, now, (now // TF.ms + 1) * TF.ms,
                                   decision["quality"] == "on_time", decision, receipt)
    if not recorded:
        raise HTTPException(409, "The paper observation changed during capture.")
    return {"recorded": recorded}
