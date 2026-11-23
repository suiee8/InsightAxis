"""Universal symbol search across every enabled provider.

Ranking depends on what the user probably meant:

- **ticker intent** ("BTC", "ETHUSDT", "AAPL", "EURUSD=X", "BTC/USDT"): exact ticker and pair
  matches first, crypto majors on USDT/USD ahead of exotic quotes.
- **name intent** ("gold", "apple", "oil"): the query is an ordinary word that shows up in
  instrument names. Commodities, indices and stocks come first; crypto only ranks high when its
  real name equals the query ("bitcoin" still finds BTC first).

Intent is decided by ``query_intent`` from the query itself and the results: a query is a name
when it is plain lowercase or title-case letters, is not a known crypto ticker, is not a trading
pair, and is a whole word in the name of at least one non-crypto result (or is in a small
fallback list of commodity and company words, used when Yahoo is unavailable).
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections.abc import Sequence
from typing import Literal

from .providers.base import Instrument, Provider
from .providers.exchange_assets import EXCHANGE_ASSETS
from .providers.names import KNOWN_CRYPTO

log = logging.getLogger(__name__)

VENUE_ORDER = ("binance", "bybit", "coinbase", "gate", "okx", "yahoo")
PER_VENUE = 8
TIMEOUT_S = 6.0

Intent = Literal["ticker", "name"]

#: Used only when no provider returned name evidence (e.g. Yahoo is down). Everything else is
#: decided from the results themselves.
FALLBACK_WORDS = frozenset(
    {
        "gold", "silver", "platinum", "palladium", "copper", "oil", "crude", "brent", "gas",
        "wheat", "corn", "coffee", "sugar", "cotton", "cocoa", "soybean", "dollar", "euro",
        "yen", "pound", "apple", "amazon", "google", "microsoft", "tesla", "nvidia", "netflix",
        "oracle", "intel", "disney", "nike", "visa", "boeing", "ford", "nasdaq", "dow", "nikkei",
    }
)  # fmt: skip

_PAIR_QUOTES = ("USDT", "USDC", "FDUSD", "USD", "EUR", "BTC", "ETH", "BUSD", "DAI")
_NAME_CLASS_BONUS = {
    "commodity": 60,
    "index": 40,
    "equity": 30,
    "etf": 28,
    "forex": 22,
    "fund": 15,
    "other": 5,
}


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def _pair(inst: Instrument) -> str:
    return inst.symbol.split(":")[0].replace("/", "").upper()


def query_intent(query: str, results: Sequence[Instrument]) -> Intent:
    raw = query.strip()
    if not raw:
        return "ticker"
    up = raw.upper()
    compact = re.sub(r"[\s/\-:_]", "", up)
    # Symbol punctuation, digits or typing in capitals all say "ticker".
    if re.search(r"[/:=^.\d\-]", raw) or (raw.isupper() and len(raw) >= 2):
        return "ticker"
    if not raw.replace(" ", "").isalpha():
        return "ticker"
    if up in KNOWN_CRYPTO:
        return "ticker"
    # A pair typed without a separator ("ethusdt"): the base is a crypto ticker or a result
    # confirms the pair.
    for q in _PAIR_QUOTES:
        if compact.endswith(q) and len(compact) > len(q) and compact[: -len(q)] in KNOWN_CRYPTO:
            return "ticker"
    if any("/" in i.symbol and _pair(i) == compact for i in results):
        return "ticker"
    w = raw.lower()
    if " " in raw:
        return "name"  # several words are never a ticker
    if any(i.asset_class != "crypto" and w in _words(i.name) for i in results):
        return "name"
    if w in FALLBACK_WORDS:
        return "name"
    return "ticker"


def _rank_ticker(inst: Instrument, q: str, position: int) -> float:
    """Comparable score across providers: exact ticker matches first, then provider order."""
    qu = q.upper()
    sym = inst.symbol.split(":")[0]
    exact = inst.symbol == qu or sym == qu or sym.replace("/", "") == qu.replace("/", "") or inst.base == qu
    product = EXCHANGE_ASSETS.get((inst.venue, inst.symbol))
    alias = product is not None and qu in {a.upper() for a in product.aliases}
    score = (100.0 if exact else 95.0 if alias else 50.0) - position * 2
    if inst.asset_class == "crypto" and inst.quote in ("USDT", "USD"):
        score += 3
    if inst.market_type == "spot":
        score += 1
    return score


def _rank_name(inst: Instrument, q: str, position: int) -> float:
    w = q.strip().lower()
    words = _words(inst.name)
    score = -position * 2.0
    if inst.asset_class == "crypto":
        # Only a real name counts ("Bitcoin"), not the ticker fallback ("GOLD").
        real_name = inst.name.lower().removesuffix(" perpetual")
        if real_name == w and real_name != inst.base.lower():
            score += 100
        elif w in words and real_name != inst.base.lower():
            score += 50
        else:
            score += 20 if inst.base.lower() == w else 5
        if inst.market_type == "spot":
            score += 1
        return score
    if w in words:
        score += 50
        if inst.name.lower().startswith(w):
            score += 10
    else:
        score += 10
    if inst.symbol.upper() == w.upper():
        score += 20
    return score + _NAME_CLASS_BONUS.get(inst.asset_class, 5)


class SymbolSearch:
    def __init__(self, providers: dict[str, Provider], ttl_s: float = 120.0) -> None:
        self.providers = providers
        self.ttl_s = ttl_s
        self._cache: dict[tuple[str, str | None], tuple[float, list[Instrument], list[str], Intent]] = {}

    async def search(
        self, query: str, *, limit: int = 30, asset_class: str | None = None
    ) -> tuple[list[Instrument], list[str], Intent]:
        """Returns (results, venues that failed or timed out, intent). Failures never hide others."""
        q = query.strip()
        key = (q.upper() if q.isupper() else q, asset_class)
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < self.ttl_s:
            return hit[1][:limit], hit[2], hit[3]

        targets = [
            (v, p) for v, p in self.providers.items() if asset_class is None or asset_class in p.asset_classes
        ]

        async def one(p: Provider) -> list[Instrument]:
            return await asyncio.wait_for(p.search(q, PER_VENUE, asset_class=asset_class), TIMEOUT_S)

        results = await asyncio.gather(*(one(p) for _, p in targets), return_exceptions=True)
        collected: list[tuple[int, Instrument]] = []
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
                collected.append((rank, inst))
        intent = query_intent(q, [i for _, i in collected])
        score = _rank_name if intent == "name" else _rank_ticker
        merged = [(score(inst, q, pos), inst) for pos, inst in collected]
        merged.sort(key=lambda x: (-x[0], _venue_pos(x[1].venue), x[1].symbol))
        seen: set[tuple[str, str]] = set()
        out: list[Instrument] = []
        for _, inst in merged:
            k = (inst.venue, inst.symbol)
            if k not in seen:
                seen.add(k)
                out.append(inst)
        if not failed:
            self._cache[key] = (time.monotonic(), out, failed, intent)
        return out[:limit], failed, intent


def _venue_pos(v: str) -> int:
    return VENUE_ORDER.index(v) if v in VENUE_ORDER else len(VENUE_ORDER)
