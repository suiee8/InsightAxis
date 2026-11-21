"""HTTP routes: health and candle history."""

from __future__ import annotations

import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from . import __version__
from .models import CandleColumns, CandlesResponse, Symbol, Venue
from .providers import HistoryProvider, UnknownSymbol, UpstreamRateLimited, UpstreamUnavailable, now_ms
from .timeframes import Timeframe

router = APIRouter()
_STARTED = time.monotonic()


def get_providers(request: Request) -> dict[str, HistoryProvider]:
    providers: dict[str, HistoryProvider] = request.app.state.providers
    return providers


@router.get("/health", tags=["ops"])
async def health(
    providers: Annotated[dict[str, HistoryProvider], Depends(get_providers)],
) -> dict[str, object]:
    feeds = {
        venue: {
            "source": p.source,
            "delayed": p.delayed,
            "state": p.status.state,
            "last_ok_at": p.status.last_ok_at,
            "last_error_at": p.status.last_error_at,
            "last_error": p.status.last_error,
            "last_latency_ms": p.status.last_latency_ms,
            "calls": p.status.calls,
            "errors": p.status.errors,
        }
        for venue, p in providers.items()
    }
    degraded = any(f["state"] == "error" for f in feeds.values())
    return {
        "status": "degraded" if degraded else "ok",
        "version": __version__,
        "server_time": now_ms(),
        "uptime_s": round(time.monotonic() - _STARTED, 1),
        "history_providers": feeds,
        "live_prices": "browser-direct (exchange WebSocket); backend relay is a fallback",
    }


@router.get(
    "/api/v1/candles", response_model=CandlesResponse, response_model_exclude_none=True, tags=["market-data"]
)
async def candles(
    request: Request,
    providers: Annotated[dict[str, HistoryProvider], Depends(get_providers)],
    symbol: Annotated[Symbol, Query(description="BASE/QUOTE, e.g. BTC/USDT")],
    timeframe: Annotated[Timeframe, Query()],
    venue: Annotated[Venue, Query()] = "binance",
    limit: Annotated[int, Query(ge=1, le=5000)] = 500,
    since: Annotated[int | None, Query(ge=0, description="Earliest bar open time, epoch ms")] = None,
    format: Annotated[Literal["columns", "rows"], Query()] = "columns",
) -> CandlesResponse:
    provider = providers.get(venue)
    if provider is None:
        raise HTTPException(404, f"venue {venue!r} is not enabled")
    limit = min(limit, request.app.state.settings.max_candles_per_request)
    try:
        rows = await provider.fetch_candles(symbol, timeframe, since=since, limit=limit)
    except UnknownSymbol as e:
        raise HTTPException(404, f"unknown symbol {symbol} on {venue}") from e
    except UpstreamRateLimited as e:
        raise HTTPException(503, f"{venue} rate-limited the history request; retry shortly") from e
    except UpstreamUnavailable as e:
        raise HTTPException(503, f"{venue} history is unavailable right now") from e

    resp = CandlesResponse(
        symbol=symbol,
        venue=venue,
        timeframe=timeframe,
        source=provider.source,
        delayed=provider.delayed,
        fetched_at=now_ms(),
        format=format,
        count=len(rows),
    )
    if format == "rows":
        resp.rows = rows
    else:
        resp.columns = CandleColumns(
            ts=[r.ts for r in rows],
            o=[r.o for r in rows],
            h=[r.h for r in rows],
            l=[r.l for r in rows],
            c=[r.c for r in rows],
            v=[r.v for r in rows],
            is_closed=[r.is_closed for r in rows],
        )
    return resp
