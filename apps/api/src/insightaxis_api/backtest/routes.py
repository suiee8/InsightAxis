"""POST /api/v1/backtest and the strategy catalogue."""

from __future__ import annotations

import asyncio
from typing import Annotated, Any, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from ..evidence_archive import ARCHIVE_BARS, ArchiveUnavailable
from ..ledger.edge import UNVALIDATED
from ..ledger.risk import bootstrap_risk
from ..market_scope import require_active_market
from ..models import Symbol, Venue
from ..provenance import candles_sha256, json_sha256, record, require_code_commit, source_sha256
from ..security import require_token
from ..timeframes import Timeframe
from .engine import bars_per_year
from .performance import summarize_portfolio_performance
from .strategies import STRATEGIES
from .walkforward import run_single, walk_forward

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_token)])
MIN_BARS = 200
MAX_POINTS = 800
MAX_TRADES = 300


class WalkForwardIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    train: int = Field(ge=30, le=20000)
    test: int = Field(ge=10, le=20000)
    score: Literal["sharpe", "total_return", "profit_factor"] = "sharpe"
    #: Candidate values per parameter, for example {"fast": [5, 9, 13], "slow": [21, 34]}.
    grid: dict[str, Annotated[list[float], Field(min_length=1, max_length=20)]]


class BacktestIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    venue: Venue
    symbol: Symbol
    timeframe: Timeframe = Field(strict=False)
    bars: int = Field(default=ARCHIVE_BARS, ge=MIN_BARS, le=ARCHIVE_BARS)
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
    require_active_market(body.venue, body.symbol)
    if body.strategy not in STRATEGIES:
        raise HTTPException(422, f"unknown strategy {body.strategy!r}")
    unknown = body.params.keys() - STRATEGIES[body.strategy].params.keys()
    if unknown:
        raise HTTPException(422, f"unknown parameters {sorted(unknown)} for {body.strategy}")
    revision = require_code_commit()
    try:
        b, receipt_sha256 = await asyncio.to_thread(
            request.app.state.archive.read, body.venue, body.symbol, body.timeframe, body.bars
        )
    except ArchiveUnavailable as e:
        raise HTTPException(422, str(e)) from None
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
                "shared_performance": summarize_portfolio_performance(
                    sim.equity,
                    bars_per_year=bars_per_year(tf_ms),
                    trade_count=m["trades"],
                    exposure=m["exposure"],
                    exposure_method="fraction of bars with an open position",
                ),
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
            "shared_performance": summarize_portfolio_performance(
                eq,
                bars_per_year=bars_per_year(tf_ms),
                trade_count=out["oos"]["trades"],
                exposure=out["oos"]["exposure"],
                exposure_method="unweighted mean of test-fold exposure",
            ),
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
        "backtest/performance.py",
        "ledger/temporal_risk.py",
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
        archive_receipt_sha256=receipt_sha256,
        rows=len(b),
        first_ts=ts[0],
        last_ts=ts[-1],
    )
    provenance["shared_performance"] = result["shared_performance"]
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
            "source": "verified Binance archive",
            "delayed": False,
        },
        "costs": costs,
        **result,
    }


def _pick(n: int) -> list[int]:
    if n <= MAX_POINTS:
        return list(range(n))
    return [int(i) for i in np.unique(np.linspace(0, n - 1, MAX_POINTS).astype(int))]


@router.get("/stats/generic-backtest")
def backtest_statistics(request: Request, run_id: Annotated[str, Query(min_length=8, max_length=32)]) -> dict[str, Any]:
    record = request.app.state.ledger.store.run_provenance(run_id)
    if record is None or record["kind"] != "backtest":
        raise HTTPException(404, "No matching generic backtest run was found.")
    provenance = record["provenance"]
    performance = provenance.get("shared_performance")
    return {
        "contract_version": "1",
        "population": {
            "source": "generic-backtest",
            "population_id": run_id,
            "status": "ok" if performance is not None else "insufficient",
            "sample_count": performance["trade_count"] if performance is not None else 0,
            "data_sha256": provenance.get("data_sha256"),
            "reason": None if performance is not None else "This historical run did not store portfolio statistics.",
        },
        "cost_basis": "net-of-costs",
        "performance": performance,
    }
