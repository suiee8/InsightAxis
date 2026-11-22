"""Universal symbol search across every enabled provider."""

from __future__ import annotations

import asyncio
import logging
import time

from .providers.base import Instrument, Provider

log = logging.getLogger(__name__)

VENUE_ORDER = ("binance", "bybit", "coinbase", "okx", "yahoo")
PER_VENUE = 8
TIMEOUT_S = 6.0


class SymbolSearch:
    def __init__(self, providers: dict[str, Provider], ttl_s: float = 120.0) -> None:
        self.providers = providers
        self.ttl_s = ttl_s
        self._cache: dict[tuple[str, str | None], tuple[float, list[Instrument], list[str]]] = {}

    async def search(
        self, query: str, *, limit: int = 30, asset_class: str | None = None
    ) -> tuple[list[Instrument], list[str]]:
        """Returns (results, venues that failed or timed out). Failures never hide other results."""
        q = query.strip()
        key = (q.upper(), asset_class)
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < self.ttl_s:
            return hit[1][:limit], hit[2]

        targets = [
            (v, p) for v, p in self.providers.items() if asset_class is None or asset_class in p.asset_classes
        ]

        async def one(p: Provider) -> list[Instrument]:
            return await asyncio.wait_for(p.search(q, PER_VENUE), TIMEOUT_S)

        results = await asyncio.gather(*(one(p) for _, p in targets), return_exceptions=True)
        merged: list[tuple[float, Instrument]] = []
        failed: list[str] = []
        for (venue, _), res in zip(targets, results, strict=True):
            if isinstance(res, BaseException):
                failed.append(venue)
                log.warning(
                    "search failed",
                    extra={"venue": venue, "error": f"{type(res).__name__}: {str(res)[:120]}"},
                )
                continue
            for rank, inst in enumerate(res):
                if asset_class and inst.asset_class != asset_class:
                    continue
                merged.append((_rank(inst, q, rank), inst))
        merged.sort(key=lambda x: (-x[0], _venue_pos(x[1].venue), x[1].symbol))
        seen: set[tuple[str, str]] = set()
        out: list[Instrument] = []
        for _, inst in merged:
            k = (inst.venue, inst.symbol)
            if k not in seen:
                seen.add(k)
                out.append(inst)
        if not failed:
            self._cache[key] = (time.monotonic(), out, failed)
        return out[:limit], failed


def _venue_pos(v: str) -> int:
    return VENUE_ORDER.index(v) if v in VENUE_ORDER else len(VENUE_ORDER)


def _rank(inst: Instrument, q: str, position: int) -> float:
    """Comparable score across providers: exact ticker matches first, then provider order."""
    qu = q.upper()
    sym = inst.symbol.split(":")[0]
    exact = inst.symbol == qu or sym == qu or sym.replace("/", "") == qu.replace("/", "") or inst.base == qu
    score = (100.0 if exact else 50.0) - position * 2
    if inst.asset_class == "crypto" and inst.quote in ("USDT", "USD"):
        score += 3
    if inst.market_type == "spot":
        score += 1
    return score
