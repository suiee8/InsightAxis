"""Replay runs: resolve replayed engine-only decisions, store the run, and serve its statistics. All results are
labelled "replayed" and never mixed with the live ledger."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from ..ai.routes import Guard
from ..feed_integrity import PRE_HOLDOUT_END_MS, PRECOMPUTE_BARS, historical_replay_block
from ..models import Symbol, Venue
from ..provenance import candles_sha256, json_sha256, record, require_code_commit, source_sha256
from ..providers import ProviderError
from ..security import require_token
from ..timeframes import Timeframe
from .replay import band_of, resolve_decisions, summarize_run
from .resolve import HORIZON_BARS

router = APIRouter(prefix="/api/v1/replay", dependencies=[Depends(require_token)])
MAX_DECISIONS = 6000


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    side: Literal["long", "short"]
    entry: float = Field(gt=0)
    stop: float = Field(gt=0)
    target1: float = Field(gt=0)
    rr1: float
    invalidation: float | None = None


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
    pre_holdout: bool = False
    decisions: list[DecisionIn] = Field(min_length=1, max_length=MAX_DECISIONS)


@router.post("/runs", status_code=201, dependencies=[Guard])
async def create_run(body: RunIn, request: Request) -> dict[str, Any]:
    tf = body.timeframe
    ds = [d.model_dump() for d in body.decisions]
    first = min(d["createdAt"] for d in ds)
    if body.venue not in request.app.state.providers:
        raise HTTPException(404, f"venue {body.venue} is not enabled")
    if body.pre_holdout and (
        len(ds) > PRECOMPUTE_BARS
        or any(d["createdAt"] >= PRE_HOLDOUT_END_MS or d["barT"] + tf.ms != d["createdAt"] for d in ds)
    ):
        raise HTTPException(422, "Decisions are outside the bounded pre-holdout replay contract.")
    revision = require_code_commit()
    try:
        history = request.app.state.history
        if body.pre_holdout:
            res = await history.get(
                body.venue, body.symbol, tf, limit=PRECOMPUTE_BARS, end=PRE_HOLDOUT_END_MS - tf.ms - 1
            )
            provider = request.app.state.providers[body.venue]
            if block := historical_replay_block(res, provider):
                raise HTTPException(422, block)
            expected = res.bars.ts[-len(ds) :].tolist()
            if [d["barT"] for d in ds] != expected:
                raise HTTPException(422, "Decision bars do not match the bounded resolution window.")
        else:
            res = await history.get(
                body.venue, body.symbol, tf, limit=len(ds) + HORIZON_BARS + 10, since=first - tf.ms
            )
    except ProviderError as e:
        raise HTTPException(502, "the market data provider failed") from e
    b = res.bars
    if len(b) == 0:
        raise HTTPException(422, "no bars after the first decision")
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
        data_sha256=json_sha256([body.decision_input_sha256, submitted_sha, resolution_sha]),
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
        resolution_rows=len(b),
        resolution_first_ts=int(b.ts[0]),
        resolution_last_ts=int(b.ts[-1]),
    )
    summary = summarize_run(out)
    summary.update(
        {
            "label": "replayed",
            "pre_holdout": body.pre_holdout,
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
    rid = request.app.state.ledger.store.add_run(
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
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> dict[str, Any]:
    service = request.app.state.ledger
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
    runs = request.app.state.ledger.store.runs(venue, symbol, timeframe.value, 1)
    return replay_breakdown(request.app.state.ledger, runs[0] if runs else None, setup, score)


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
