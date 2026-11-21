"""ccxt-backed history provider (REST ``fetch_ohlcv``)."""

from __future__ import annotations

import asyncio
import logging
import time

import ccxt
import ccxt.async_support as ccxt_async

from ..models import Candle
from ..timeframes import Timeframe, is_closed
from .base import ProviderStatus, UnknownSymbol, UpstreamRateLimited, UpstreamUnavailable, now_ms

log = logging.getLogger(__name__)


class CcxtHistoryProvider:
    delayed = False

    def __init__(self, venue: str, *, timeout_ms: int, exchange: object | None = None) -> None:
        if exchange is None:
            cls = getattr(ccxt_async, venue, None)
            if cls is None:
                raise ValueError(f"ccxt has no exchange named {venue!r}")
            exchange = cls(
                {"enableRateLimit": True, "timeout": timeout_ms, "options": {"defaultType": "spot"}}
            )
        self._ex = exchange
        self.venue = venue
        self.source = f"ccxt:{venue}"
        self.status = ProviderStatus()
        self._markets_lock = asyncio.Lock()
        self._markets_ready = False

    async def _ensure_markets(self) -> None:
        if self._markets_ready:
            return
        async with self._markets_lock:
            if not self._markets_ready:
                await self._ex.load_markets()  # type: ignore[attr-defined]
                self._markets_ready = True

    async def fetch_candles(
        self, symbol: str, timeframe: Timeframe, *, since: int | None, limit: int
    ) -> list[Candle]:
        t0 = time.perf_counter()
        try:
            await self._ensure_markets()
            markets: dict[str, dict[str, object]] = self._ex.markets  # type: ignore[attr-defined]
            market = markets.get(symbol)
            if market is None or not market.get("spot"):
                raise UnknownSymbol(f"{symbol} is not a spot market on {self.venue}")
            raw = await self._ex.fetch_ohlcv(symbol, timeframe.value, since=since, limit=limit)  # type: ignore[attr-defined]
        except UnknownSymbol:
            raise
        except ccxt.BadSymbol as e:
            raise UnknownSymbol(str(e)) from e
        except (ccxt.RateLimitExceeded, ccxt.DDoSProtection) as e:
            self.status.fail(e)
            raise UpstreamRateLimited(str(e)) from e
        except (ccxt.NetworkError, ccxt.ExchangeError) as e:
            self.status.fail(e)
            log.warning(
                "history fetch failed", extra={"venue": self.venue, "symbol": symbol, "error": str(e)[:200]}
            )
            raise UpstreamUnavailable(str(e)) from e
        self.status.ok((time.perf_counter() - t0) * 1000)
        return normalize_ohlcv(raw, symbol=symbol, venue=self.venue, timeframe=timeframe, now=now_ms())

    async def close(self) -> None:
        await self._ex.close()  # type: ignore[attr-defined]


def normalize_ohlcv(
    raw: list[list[float | int | None]], *, symbol: str, venue: str, timeframe: Timeframe, now: int
) -> list[Candle]:
    """ccxt rows ``[ts, o, h, l, c, v]`` -> sorted, de-duplicated candles; incomplete rows are dropped."""
    by_ts: dict[int, Candle] = {}
    for row in raw:
        if len(row) < 6 or any(x is None for x in row[:6]):
            continue
        ts = int(row[0])  # type: ignore[arg-type]
        by_ts[ts] = Candle(
            symbol=symbol,
            venue=venue,
            timeframe=timeframe,
            ts=ts,
            o=float(row[1]),  # type: ignore[arg-type]
            h=float(row[2]),  # type: ignore[arg-type]
            l=float(row[3]),  # type: ignore[arg-type]
            c=float(row[4]),  # type: ignore[arg-type]
            v=float(row[5]),  # type: ignore[arg-type]
            is_closed=is_closed(ts, timeframe, now),
        )
    return [by_ts[k] for k in sorted(by_ts)]
