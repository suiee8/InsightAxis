"""History service: serves candles from the DuckDB store and fills gaps from providers.

Rules:
- only final bars (``is_closed`` with the provider's settle time) are stored;
- ranges fetched from upstream are recorded as covered, so empty stretches are not refetched;
- the forming bar is never stored; it is fetched fresh on every "latest" request;
- the service never invents bars: if upstream fails and the store has nothing, it raises.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

import numpy as np

from .providers.base import Instrument, Provider, UpstreamRateLimited, UpstreamUnavailable, now_ms
from .store import Bars, CandleStore, missing_ranges
from .timeframes import Timeframe, is_closed, last_closed_open

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class HistoryResult:
    instrument: Instrument
    tf: Timeframe
    bars: Bars
    #: The forming (not yet final) bar, if the market has one right now.
    forming: list[float] | None
    #: True when older bars may exist before ``bars.ts[0]``.
    has_more: bool
    #: Set when upstream failed and the response came from the store only.
    stale: bool
    fetched_at: int
    latest_received: bool | None = None


class HistoryService:
    def __init__(self, store: CandleStore, providers: dict[str, Provider]) -> None:
        self.store = store
        self.providers = providers
        self._locks: dict[str, asyncio.Lock] = {}

    def _lock(self, key: str) -> asyncio.Lock:
        lock = self._locks.get(key)
        if lock is None:
            lock = self._locks[key] = asyncio.Lock()
        return lock

    async def _fill(self, p: Provider, inst: Instrument, tf: Timeframe, start: int, end: int) -> None:
        """Fetch every uncovered sub-range of [start, end] and store its final bars."""
        if end < start:
            return
        key = f"{p.venue}|{inst.symbol}|{tf.value}"
        async with self._lock(key):
            covered = await self.store.acovered(p.venue, inst.symbol, tf.value)
            gaps = missing_ranges(covered, start, end, tf.ms)
            for g0, g1 in gaps:
                rows = await p.fetch_range(inst.symbol, tf, g0, g1)
                now = now_ms()
                final = [r for r in rows if is_closed(int(r[0]), tf, now, p.settle_ms)]
                await self.store.aupsert(p.venue, inst.symbol, tf.value, Bars.from_rows(final))
                lag = getattr(p, "coverage_lag_ms", 0)
                cover_end = min(g1, last_closed_open(tf, now - lag, p.settle_ms))
                await self.store.aadd_coverage(p.venue, inst.symbol, tf.value, g0, cover_end, tf.ms)
                log.info(
                    "backfilled",
                    extra={
                        "venue": p.venue,
                        "symbol": inst.symbol,
                        "tf": tf.value,
                        "start": g0,
                        "end": g1,
                        "bars": len(final),
                    },
                )

    async def get(
        self,
        venue: str,
        symbol: str,
        tf: Timeframe,
        *,
        limit: int,
        end: int | None = None,
        since: int | None = None,
        floor_ms: int | None = None,
    ) -> HistoryResult:
        """
        - default: the latest ``limit`` final bars plus the forming bar;
        - ``end``: up to ``limit`` final bars with ts <= end (scroll-back paging, no forming bar);
        - ``since``: final bars with ts >= since (reconnect backfill) plus the forming bar.
        """
        p = self.providers[venue]
        inst = await p.instrument(symbol)
        now = now_ms()
        newest_final = last_closed_open(tf, now, p.settle_ms)
        earliest = p.earliest(symbol, tf, now)
        if floor_ms is not None:
            earliest = max(earliest or 0, floor_ms)
        factor = max(0.05, p.session_factor(symbol))
        stale = False

        top = newest_final if end is None else min(end, newest_final)
        if since is not None:
            lo = max(since, earliest or since)
            windows = [lo]
        else:
            span = int(limit * tf.ms / factor * 1.15) + tf.ms
            # Widen up to three times when sessions or outages leave too few bars in the window.
            windows = [top - span * k for k in (1, 2, 4)]
        bars = Bars.empty()
        for lo in windows:
            lo = max(lo, earliest) if earliest is not None else lo
            lo -= lo % tf.ms  # align to the bar grid so coverage intervals stay tidy
            if floor_ms is not None and top < floor_ms:
                break
            try:
                await self._fill(p, inst, tf, lo, top)
            except (UpstreamUnavailable, UpstreamRateLimited) as e:
                stale = True
                log.warning(
                    "serving history from store only",
                    extra={"venue": venue, "symbol": symbol, "error": str(e)[:160]},
                )
            read_start = max(lo, since) if since is not None else lo
            bars = await self.store.aread(
                venue, symbol, tf.value, read_start, top, None if since is not None else limit
            )
            if since is not None or len(bars) >= limit or (earliest is not None and lo <= earliest) or stale:
                break

        forming: list[float] | None = None
        latest_received: bool | None = None
        if end is None:
            try:
                latest = await p.fetch_latest(symbol, tf, 3)
                latest_received = bool(latest)
                now = now_ms()
                last_t = int(bars.ts[-1]) if len(bars) else -1
                newer = [r for r in latest if r[0] > last_t and (since is None or r[0] >= since)]
                extra_final = [r for r in newer if is_closed(int(r[0]), tf, now, p.settle_ms)]
                if extra_final:
                    await self.store.aupsert(venue, symbol, tf.value, Bars.from_rows(extra_final))
                # Bars whose bucket has ended but are not settled yet are returned as closed
                # (the live feed amends them if they change) but are not stored.
                ended = [r for r in newer if is_closed(int(r[0]), tf, now)]
                if ended:
                    bars = _append(bars, Bars.from_rows(ended))
                open_rows = [r for r in newer if not is_closed(int(r[0]), tf, now)]
                forming = open_rows[-1] if open_rows else None
            except (UpstreamUnavailable, UpstreamRateLimited):
                stale = True
            if since is None and len(bars) > limit:
                bars = _tail(bars, limit)

        if len(bars) == 0 and forming is None and stale:
            raise UpstreamUnavailable(f"{venue} history is unavailable and nothing is stored for {symbol}")
        first = int(bars.ts[0]) if len(bars) else top
        has_more = earliest is None or first - tf.ms >= earliest
        if since is None and len(bars) < limit and earliest is None:
            # A 24/7 crypto window came back short even after widening: likely the listing start.
            has_more = len(bars) > 0 and len(bars) >= limit // 2
        return HistoryResult(inst, tf, bars, forming, has_more, stale, now_ms(), latest_received)


def _append(a: Bars, b: Bars) -> Bars:
    return Bars(
        np.concatenate([a.ts, b.ts]),
        np.concatenate([a.o, b.o]),
        np.concatenate([a.h, b.h]),
        np.concatenate([a.l, b.l]),
        np.concatenate([a.c, b.c]),
        np.concatenate([a.v, b.v]),
        np.concatenate([a.buy_volume(), b.buy_volume()]),
    )


def _tail(a: Bars, n: int) -> Bars:
    return Bars(a.ts[-n:], a.o[-n:], a.h[-n:], a.l[-n:], a.c[-n:], a.v[-n:], a.buy_volume()[-n:])
