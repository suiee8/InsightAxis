"""HTTP and WebSocket routes."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, WebSocket

from . import __version__
from .clock import SKEW_WARN_MS
from .evidence_archive import ARCHIVE_BARS, ArchiveUnavailable
from .feed_integrity import HOLDOUT_END_MS, verdict_block
from .history import HistoryService
from .ledger.perp_models import EARLIEST as PERP_START
from .market_scope import matching_markets, require_active_market
from .models import (
    Candle,
    CandleColumns,
    CandlesResponse,
    InstrumentOut,
    Symbol,
    Venue,
    check_symbol,
    check_venue,
)
from .providers import (
    Provider,
    ProviderError,
    Quote,
    UnknownSymbol,
    UnsupportedTimeframe,
    UpstreamRateLimited,
    UpstreamUnavailable,
    now_ms,
)
from .providers.exchange_assets import EXCHANGE_ASSETS
from .security import require_token
from .timeframes import Timeframe, last_closed_open

router = APIRouter()
_STARTED = time.monotonic()


def _providers(request: Request) -> dict[str, Provider]:
    return request.app.state.providers  # type: ignore[no-any-return]


def _provider(request: Request, venue: str) -> Provider:
    p = _providers(request).get(venue)
    if p is None:
        raise HTTPException(404, f"venue {venue!r} is not enabled")
    return p


async def _guard[T](aw: Awaitable[T], what: str) -> T:
    """Map provider failures to HTTP errors. Never substitutes made-up data."""
    try:
        return await aw
    except UnknownSymbol as e:
        raise HTTPException(404, str(e)[:200]) from e
    except UnsupportedTimeframe as e:
        raise HTTPException(422, str(e)[:200]) from e
    except UpstreamRateLimited as e:
        raise HTTPException(503, f"{what}: upstream rate limit; retry shortly") from e
    except (UpstreamUnavailable, ProviderError) as e:
        raise HTTPException(503, f"{what}: upstream unavailable") from e
    except TimeoutError as e:
        raise HTTPException(504, f"{what}: upstream timed out") from e


@router.get("/health", tags=["ops"])
async def health(request: Request) -> dict[str, Any]:
    providers = _providers(request)
    clock = request.app.state.clock
    feeds = {
        v: {
            "source": p.source,
            **p.status.to_dict(),
            "clock": (s.to_dict() if (s := clock.samples.get(v)) else None),
        }
        for v, p in providers.items()
    }
    skewed = [v for v, s in clock.samples.items() if abs(s.offset_ms) > SKEW_WARN_MS]
    degraded = any(f["state"] == "error" for f in feeds.values()) or bool(skewed)
    store = request.app.state.store
    return {
        "status": "degraded" if degraded else "ok",
        "version": __version__,
        "server_time": now_ms(),
        "uptime_s": round(time.monotonic() - _STARTED, 1),
        "providers": feeds,
        "clock_skewed_venues": skewed,
        "store": {"path": store.path, "candles": await asyncio.to_thread(store.count)},
        "relay": request.app.state.relay.stats(),
        "live_prices": "browser-direct where supported; backend relay otherwise",
    }


@router.get("/api/v1/time", tags=["ops"])
async def server_time(request: Request) -> dict[str, Any]:
    """Server clock plus each exchange's measured offset (exchange minus server, ms)."""
    clock = request.app.state.clock
    return {"server_time": now_ms(), "venues": {v: s.to_dict() for v, s in clock.samples.items()}}


@router.get("/api/v1/instrument", tags=["market-data"])
async def instrument(
    request: Request, venue: Annotated[Venue, Query()], symbol: Annotated[Symbol, Query()]
) -> InstrumentOut:
    require_active_market(venue, symbol)
    p = _provider(request, venue)
    inst = await _guard(p.instrument(symbol), "instrument")
    return InstrumentOut(**inst.to_dict())


@router.get(
    "/api/v1/candles", response_model=CandlesResponse, response_model_exclude_none=True, tags=["market-data"]
)
async def candles(
    request: Request,
    symbol: Annotated[Symbol, Query(description="e.g. BTC/USDT, BTC/USDT:USDT, AAPL, EURUSD=X")],
    timeframe: Annotated[Timeframe, Query()],
    venue: Annotated[Venue, Query()] = "binance",
    limit: Annotated[int, Query(ge=1, le=20_000)] = 1000,
    end: Annotated[int | None, Query(ge=0, description="Page backwards: bars with ts <= end")] = None,
    since: Annotated[int | None, Query(ge=0, description="Backfill: bars with ts >= since")] = None,
    format: Annotated[Literal["columns", "rows"], Query()] = "columns",
    pre_holdout: bool = False,
    full_window: bool = False,
    paper_live: bool = False,
    paper_research: bool = False,
) -> CandlesResponse:
    market = require_active_market(venue, symbol)
    if end is not None and since is not None:
        raise HTTPException(422, "use either end (paging back) or since (backfill), not both")
    if full_window and not pre_holdout:
        raise HTTPException(422, "The full window is available only from the verified archive.")
    if paper_research and (pre_holdout or not paper_live):
        raise HTTPException(422, "Research candles require the live paper source.")
    if pre_holdout:
        if full_window:
            require_token(request)
        if end is not None or since is not None or paper_live or format != "columns":
            raise HTTPException(422, "Historical evidence uses its fixed window and column format.")
        try:
            bars, receipt_sha = await asyncio.to_thread(
                request.app.state.archive.read,
                venue,
                symbol,
                timeframe,
                None if full_window else min(limit, ARCHIVE_BARS),
            )
        except ArchiveUnavailable as e:
            raise HTTPException(422, str(e)) from None
        base, quote = symbol.split(":")[0].split("/")
        instrument = InstrumentOut(
            venue=venue,
            symbol=symbol,
            name=base,
            asset_class=market["assetClass"],
            market_type=market["marketType"],
            base=base,
            quote=quote,
            exchange=venue,
            delayed=False,
            transport="direct",
            timeframes=["4h", "1d"],
        )
        return CandlesResponse(
            venue=venue,
            symbol=symbol,
            timeframe=timeframe,
            source="verified Binance archive",
            delayed=False,
            fetched_at=now_ms(),
            has_more=False,
            stale=False,
            instrument=instrument,
            format="columns",
            count=len(bars),
            receipt_sha256=receipt_sha,
            columns=CandleColumns(
                ts=bars.ts.tolist(),
                o=bars.o.tolist(),
                h=bars.h.tolist(),
                l=bars.l.tolist(),
                c=bars.c.tolist(),
                v=bars.v.tolist(),
                bv=[None if v != v else v for v in bars.buy_volume().tolist()],
                is_closed=[True] * len(bars),
            ),
        )
    provider = _provider(request, venue)
    limit = min(limit, request.app.state.settings.max_candles_per_request)
    if paper_live:
        if end is not None or since is not None or provider.session_factor(symbol) != 1:
            raise HTTPException(422, "Live paper logging requires the latest bars of a continuous market.")
        since = last_closed_open(timeframe, now_ms(), provider.settle_ms) - (limit - 1) * timeframe.ms
        if paper_research:
            since = max(since, HOLDOUT_END_MS)
        if since < HOLDOUT_END_MS:
            raise HTTPException(422, "The live paper warmup would cross the sealed holdout.")
    history: HistoryService = request.app.state.history
    bounds = {"floor_ms": PERP_START} if market["marketType"] == "perp" else {}
    res = await _guard(
        history.get(venue, symbol, timeframe, limit=limit, end=end, since=since, **bounds), "history"
    )
    if since is not None and len(res.bars) > 5 * limit:
        raise HTTPException(413, "backfill range too large; reload history instead")
    if paper_live:
        if not paper_research and len(res.bars) != limit:
            raise HTTPException(422, f"Live paper {timeframe.value} needs {limit} closed bars.")
        if block := verdict_block(res, provider):
            raise HTTPException(422, block)

    ts = [int(x) for x in res.bars.ts]
    cols = {
        "ts": ts,
        "o": res.bars.o.tolist(),
        "h": res.bars.h.tolist(),
        "l": res.bars.l.tolist(),
        "c": res.bars.c.tolist(),
        "v": res.bars.v.tolist(),
        "bv": [None if x != x else float(x) for x in res.bars.buy_volume().tolist()],  # NaN -> null
        "is_closed": [True] * len(ts),
    }
    if res.forming is not None:
        f = res.forming
        for k, x in zip(("ts", "o", "h", "l", "c", "v"), f[:6], strict=True):
            cols[k].append(int(x) if k == "ts" else float(x))  # type: ignore[attr-defined]
        cols["bv"].append(float(f[6]) if len(f) > 6 and f[6] is not None else None)  # type: ignore[attr-defined]
        cols["is_closed"].append(False)
    resp = CandlesResponse(
        symbol=symbol,
        venue=venue,
        timeframe=timeframe,
        source=provider.source,
        delayed=res.instrument.delayed,
        fetched_at=res.fetched_at,
        has_more=res.has_more,
        stale=res.stale,
        verdict_block=verdict_block(res, provider) if end is None and since is None else None,
        instrument=InstrumentOut(**res.instrument.to_dict()),
        format=format,
        count=len(cols["ts"]),
    )
    if format == "columns":
        resp.columns = CandleColumns(**cols)  # type: ignore[arg-type]
    else:
        resp.rows = [
            Candle(
                symbol=symbol,
                venue=venue,
                timeframe=timeframe,
                ts=cols["ts"][i],  # type: ignore[arg-type]
                o=cols["o"][i],  # type: ignore[arg-type]
                h=cols["h"][i],  # type: ignore[arg-type]
                l=cols["l"][i],  # type: ignore[arg-type]
                c=cols["c"][i],  # type: ignore[arg-type]
                v=cols["v"][i],  # type: ignore[arg-type]
                bv=cols["bv"][i],  # type: ignore[arg-type]
                is_closed=cols["is_closed"][i],  # type: ignore[arg-type]
            )
            for i in range(len(cols["ts"]))
        ]
    return resp


@router.get("/api/v1/symbols/search", tags=["market-data"])
async def search(
    request: Request,
    q: Annotated[str, Query(min_length=1, max_length=40, pattern=r"^[\w\s./:=^&-]+$")],
    asset_class: Annotated[
        Literal["crypto", "equity", "etf", "fund", "forex", "commodity", "index"] | None, Query()
    ] = None,
    limit: Annotated[int, Query(ge=1, le=60)] = 30,
) -> dict[str, Any]:
    results = []
    failed = set()
    for market in matching_markets(q, asset_class)[:limit]:
        venue = market["venue"]
        try:
            provider = _provider(request, venue)
            result = await _guard(provider.instrument(market["symbol"]), "instrument")
        except HTTPException:
            failed.add(venue)
        else:
            results.append(result.to_dict())
    # A missing contract does not make a responding venue unavailable.
    failed.difference_update(item["venue"] for item in results)
    return {"query": q, "results": results, "unavailable_venues": sorted(failed), "intent": "ticker"}


@router.get("/api/v1/quotes", tags=["market-data"])
async def quotes(
    request: Request,
    ids: Annotated[str, Query(max_length=2000, description="Comma-separated venue:symbol, e.g. yahoo:AAPL")],
) -> dict[str, Any]:
    by_venue: dict[str, list[str]] = {}
    for item in ids.split(","):
        venue, _, symbol = item.strip().partition(":")
        if not symbol:
            raise HTTPException(422, f"bad id {item!r}; expected venue:symbol")
        try:
            check_venue(venue)
            check_symbol(symbol)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
        require_active_market(venue, symbol)
        by_venue.setdefault(venue, []).append(symbol)
    if sum(len(v) for v in by_venue.values()) > 60:
        raise HTTPException(422, "at most 60 ids per request")
    providers = _providers(request)

    async def one(venue: str, syms: list[str]) -> tuple[str, dict[str, Any] | str]:
        p = providers.get(venue)
        if p is None:
            return venue, "venue not enabled"
        try:
            qs = await asyncio.wait_for(p.quotes(syms), 15)
            return venue, {s: q.to_dict() for s, q in qs.items()}
        except Exception as e:
            return venue, f"{type(e).__name__}"

    results = await asyncio.gather(*(one(v, s) for v, s in by_venue.items()))
    out: dict[str, Any] = {}
    errors: dict[str, str] = {}
    for venue, r in results:
        if isinstance(r, str):
            errors[venue] = r
        else:
            for s, q in r.items():
                out[f"{venue}:{s}"] = q

    fetched_at = now_ms()
    missing = [(venue, symbol) for venue, symbols in by_venue.items()
               for symbol in symbols if f"{venue}:{symbol}" not in out]
    last_closes: dict[str, Any] = {}
    if missing:
        def stored_closes() -> dict[str, Any]:
            stored = {}
            store = request.app.state.store
            for venue, symbol in missing:
                candidates = []
                for tf in (Timeframe.H4, Timeframe.D1):
                    bars = store.read(venue, symbol, tf.value, 0, last_closed_open(tf, fetched_at), 1)
                    if len(bars.ts):
                        candidates.append({
                            "price": float(bars.c[-1]), "ts": int(bars.ts[-1]) + tf.ms,
                            "timeframe": tf.value,
                        })
                if candidates:
                    stored[f"{venue}:{symbol}"] = max(candidates, key=lambda row: row["ts"])
            return stored

        last_closes = await asyncio.to_thread(stored_closes)

    return {"quotes": out, "last_closes": last_closes, "errors": errors, "fetched_at": fetched_at}


@router.get("/api/v1/derivatives", tags=["market-data"])
async def derivatives(
    request: Request, venue: Annotated[Venue, Query()], symbol: Annotated[Symbol, Query()]
) -> dict[str, Any]:
    require_active_market(venue, symbol)
    if ":" not in symbol:
        return {"available": False, "reason": "Spot market."}
    p = _provider(request, venue)
    fn = getattr(p, "derivatives", None)
    if fn is None:
        return {"available": False, "reason": f"{venue} has no derivatives data"}
    data = await _guard(fn(symbol), "derivatives")
    if data is None:
        return {"available": False, "reason": f"no linear perpetual for {symbol} on {venue}"}
    return {"available": True, **data}


@router.get("/api/v1/heatmap", tags=["market-data"])
async def heatmap(
    request: Request, universe: Annotated[Literal["crypto", "global"], Query()] = "crypto"
) -> dict[str, Any]:
    providers = _providers(request)
    async def listed_quotes(venue: str, symbols: list[str]) -> dict[str, Quote]:
        provider = providers.get(venue)
        if provider is None:
            return {}
        try:
            return await provider.quotes(symbols)
        except ProviderError:
            return {}

    by_venue: dict[str, list[str]] = {}
    products = {
        key: asset for key, asset in EXCHANGE_ASSETS.items()
        if universe == "global" or asset.asset_class == "crypto"
    }
    for venue, symbol in products:
        by_venue.setdefault(venue, []).append(symbol)
    responses = await asyncio.gather(*(listed_quotes(venue, symbols) for venue, symbols in by_venue.items()))
    quotes = {(q.venue, q.symbol): q for response in responses for q in response.values()}
    tiles = [
        {**quotes[key].to_dict(), "name": asset.name, "asset_class": asset.asset_class}
        for key, asset in products.items()
        if key in quotes and not quotes[key].delayed
    ]
    missing = [
        asset.name for key, asset in products.items() if key not in quotes or quotes[key].delayed
    ]
    return {
        "universe": universe,
        "delayed": False,
        "tiles": tiles,
        "missing": missing,
        "fetched_at": now_ms(),
    }


@router.websocket("/ws/v1/live")
async def live(ws: WebSocket) -> None:
    await ws.app.state.relay.serve(ws)
