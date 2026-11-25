"""POST /api/v1/backtest and the strategy catalogue."""

from __future__ import annotations

import asyncio
from typing import Annotated, Any, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..ledger.edge import UNVALIDATED
from ..ledger.risk import bootstrap_risk
from ..models import Symbol, Venue
from ..provenance import candles_sha256, json_sha256, record, require_code_commit, source_sha256
from ..providers import ProviderError
from ..security import require_token
from ..timeframes import Timeframe
from .strategies import STRATEGIES
from .walkforward import run_single, walk_forward

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])
MIN_BARS = 200
MAX_POINTS = 800
MAX_TRADES = 300


class WalkForwardIn(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    train: int = Field(ge=30, le=20000)
    test: int = Field(ge=10, le=20000)
    score: Literal["sharpe", "total_return", "profit_factor"] = "sharpe"
    #: Candidate values per parameter, for example {"fast": [5, 9, 13], "slow": [21, 34]}.
    grid: dict[str, Annotated[list[float], Field(min_length=1, max_length=20)]]


class BacktestIn(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    venue: Venue
    symbol: Symbol
    timeframe: Timeframe
    bars: int = Field(default=2000, ge=MIN_BARS, le=20000)
    strategy: str
    params: dict[str, float] = Field(default_factory=dict)
    allow_short: bool = False
    fee_bps: float = Field(default=10.0, ge=0, le=500)
    slippage_bps: float = Field(default=2.0, ge=0, le=500)
    walk_forward: WalkForwardIn | None = None


@router.get("/backtest/strategies")
async def strategies() -> dict[str, Any]:
    return {
        "strategies": [
            {
                "id": s.id,
                "edge_status": UNVALIDATED,
                "name": s.name,
                "doc": s.doc,
                "params": {k: {"default": d, "min": lo, "max": hi} for k, (d, lo, hi) in s.params.items()},
            }
            for s in STRATEGIES.values()
        ],
        "defaults": {"fee_bps": 10.0, "slippage_bps": 2.0},
        "engine": "built-in (numba kernel, Polars results)",
    }


@router.post("/backtest")
async def backtest(body: BacktestIn, request: Request) -> dict[str, Any]:
    if body.strategy not in STRATEGIES:
        raise HTTPException(422, f"unknown strategy {body.strategy!r}")
    if body.venue not in request.app.state.providers:
        raise HTTPException(404, f"venue {body.venue} is not enabled")
    unknown = body.params.keys() - STRATEGIES[body.strategy].params.keys()
    if unknown:
        raise HTTPException(422, f"unknown parameters {sorted(unknown)} for {body.strategy}")
    revision = require_code_commit()
    limit = min(body.bars, request.app.state.settings.max_candles_per_request)
    try:
        res = await request.app.state.history.get(body.venue, body.symbol, body.timeframe, limit=limit)
    except ProviderError as e:
        raise HTTPException(502, "the market data provider failed") from e
    b = res.bars
    if len(b) < MIN_BARS:
        raise HTTPException(422, f"only {len(b)} closed bars available; need at least {MIN_BARS}")
    arrays = {"o": b.o, "h": b.h, "l": b.l, "c": b.c}
    ts = [int(x) for x in b.ts]
    tf_ms = body.timeframe.ms

    def work() -> dict[str, Any]:
        if body.walk_forward is None:
            sim, m = run_single(
                arrays,
                body.strategy,
                body.params,
                allow_short=body.allow_short,
                fee_bps=body.fee_bps,
                slippage_bps=body.slippage_bps,
                tf_ms=tf_ms,
            )
            trades = sim.trades.tail(MAX_TRADES)
            return {
                "mode": "single",
                "metrics": m,
                "risk_simulation": bootstrap_risk(sim.trades["ret"].to_list(), basis="entry equity"),
                "equity": [{"t": ts[i], "v": float(sim.equity[i])} for i in _pick(len(ts))],
                "buy_hold": [{"t": ts[i], "v": float(b.c[i] / b.c[0])} for i in _pick(len(ts))],
                "trades": [
                    {**r, "entry_t": ts[r["entry_bar"]], "exit_t": ts[r["exit_bar"]]}
                    for r in trades.to_dicts()
                ],
            }
        wf = body.walk_forward
        out = walk_forward(
            arrays,
            body.strategy,
            wf.grid,
            train=wf.train,
            test=wf.test,
            by=wf.score,
            allow_short=body.allow_short,
            fee_bps=body.fee_bps,
            slippage_bps=body.slippage_bps,
            tf_ms=tf_ms,
        )
        idx = out.pop("oos_index")
        eq = out.pop("oos_equity")
        pts = _pick(len(eq))
        bh0 = float(b.c[idx[0]])
        return {
            "mode": "walk_forward",
            **out,
            "equity": [{"t": ts[idx[i]], "v": float(eq[i])} for i in pts],
            "buy_hold": [{"t": ts[idx[i]], "v": float(b.c[idx[i]] / bh0)} for i in pts],
            "fold_times": [
                {
                    "train": [ts[f["train"][0]], ts[f["train"][1]]],
                    "test": [ts[f["test"][0]], ts[f["test"][1]]],
                }
                for f in out["folds"]
            ],
        }

    try:
        result = await asyncio.to_thread(work)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    params = body.model_dump()
    costs = {
        "fee_bps_per_side": body.fee_bps,
        "slippage_bps_per_side": body.slippage_bps,
        "execution": "next bar open",
        "funding": "none",
    }
    code_sha = source_sha256(
        "backtest/engine.py",
        "backtest/strategies.py",
        "backtest/walkforward.py",
        "backtest/routes.py",
        "ledger/risk.py",
    )
    effective_params = {k: body.params.get(k, d) for k, (d, _, _) in STRATEGIES[body.strategy].params.items()}
    fingerprint = json_sha256(
        {
            "code_sha256": code_sha,
            "strategy": body.strategy,
            "params": effective_params,
            "timeframe": body.timeframe,
            "allow_short": body.allow_short,
            "walk_forward": params["walk_forward"],
            "grid_order": list(body.walk_forward.grid) if body.walk_forward else None,
        }
    )[:16]
    provenance = record(
        revision=revision,
        data_sha256=candles_sha256(b),
        engine_fingerprint=fingerprint,
        cost_model=costs,
        code_sha256=code_sha,
        rows=len(b),
        first_ts=ts[0],
        last_ts=ts[-1],
    )
    run_id = request.app.state.ledger.store.add_backtest_provenance(params, provenance)
    return {
        "id": run_id,
        "edge_status": UNVALIDATED,
        "request": params,
        "provenance": provenance,
        "data": {
            "bars": len(b),
            "first_t": ts[0],
            "last_t": ts[-1],
            "source": res.instrument.venue,
            "delayed": res.instrument.delayed,
        },
        "costs": costs,
        **result,
    }


def _pick(n: int) -> list[int]:
    if n <= MAX_POINTS:
        return list(range(n))
    return [int(i) for i in np.unique(np.linspace(0, n - 1, MAX_POINTS).astype(int))]
