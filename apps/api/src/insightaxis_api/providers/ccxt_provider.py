"""ccxt provider: crypto history (REST), search over exchange markets, quotes, derivatives context."""

from __future__ import annotations

import asyncio
import logging
import math
import time
from itertools import pairwise
from typing import Any

import ccxt
import ccxt.async_support as ccxt_async

from ..feed_integrity import HOLDOUT_END_MS
from ..timeframes import Timeframe
from .base import (
    AssetClass,
    Instrument,
    ProviderStatus,
    Quote,
    Transport,
    UnknownSymbol,
    UnsupportedTimeframe,
    UpstreamRateLimited,
    UpstreamUnavailable,
    now_ms,
)
from .exchange_assets import EXCHANGE_ASSETS
from .names import crypto_name

log = logging.getLogger(__name__)

#: Market types loaded per venue. Options and inverse markets are skipped (not charted, and
#: some of their endpoints are slow or region-blocked).
MARKET_TYPES: dict[str, list[str]] = {
    "binance": ["spot", "linear"],
    "bybit": ["spot", "linear"],
    "okx": ["spot", "swap"],
    "coinbase": ["spot"],
    "gate": ["spot"],
}

#: How live bars reach the browser, per venue and market type. "direct" venues have a
#: browser adapter in the web worker; the rest go through the backend relay (ccxt.pro).
TRANSPORT: dict[tuple[str, str], Transport] = {
    ("binance", "spot"): "direct",
    ("binance", "perp"): "relay",  # fstream.binance.com is not reachable from every browser region
    ("bybit", "spot"): "direct",
    ("bybit", "perp"): "direct",
}

PREFERRED_QUOTES = ("USDT", "USD", "USDC", "FDUSD", "EUR", "BTC")
MAX_PAGES = 120


def tick_to_decimals(tick: float | None) -> int | None:
    if not tick or tick <= 0:
        return None
    if tick >= 1:
        return 0
    return min(12, max(0, math.ceil(-math.log10(tick) - 1e-9)))


def parse_binance_klines(raw: list[list[object]]) -> list[list[float]]:
    """Binance kline rows -> ``[ts, o, h, l, c, v, taker_buy_base_volume]``.

    Binance rows are ``[openTime, o, h, l, c, volume, closeTime, quoteVolume, trades, takerBuyBase,
    takerBuyQuote, ignore]`` with numbers as strings. The taker-buy volume is what lets the page show
    volume delta and CVD from real data.
    """
    out: list[list[float]] = []
    for r in raw:
        if len(r) < 10:
            continue
        out.append([int(r[0]), *(float(x) for x in r[1:6]), float(r[9])])  # type: ignore[call-overload, arg-type]
    return out


def _err(e: Exception) -> Exception:
    if isinstance(e, ccxt.BadSymbol):
        return UnknownSymbol(str(e))
    if isinstance(e, (ccxt.RateLimitExceeded, ccxt.DDoSProtection)):
        return UpstreamRateLimited(str(e))
    return UpstreamUnavailable(str(e))


class CcxtProvider:
    @property
    def asset_classes(self) -> tuple[AssetClass, ...]:
        return tuple(dict.fromkeys(("crypto", *(
            asset.asset_class for (venue, _), asset in EXCHANGE_ASSETS.items() if venue == self.venue
        ))))

    settle_ms = 2_000

    def __init__(self, venue: str, *, timeout_ms: int, exchange: Any | None = None) -> None:
        if exchange is None:
            cls = getattr(ccxt_async, venue, None)
            if cls is None:
                raise ValueError(f"ccxt has no exchange named {venue!r}")
            from ..outbound import ExchangeTransport
            class GuardedExchange(ExchangeTransport,cls):
                pass
            exchange = GuardedExchange({
                "enableRateLimit": True,
                "timeout": timeout_ms,
                "aiohttp_trust_env": False,
                "options": {"include_OS_certificates": True},
            })
            # Narrow the market types loaded where the venue exposes that option as a dict
            # (coinbase uses a string here, so it is left alone).
            fm = exchange.options.get("fetchMarkets")
            if isinstance(fm, dict) and venue in MARKET_TYPES:
                fm["types"] = MARKET_TYPES[venue]
        self._ex = exchange
        self.venue = venue
        self.source = f"ccxt:{venue}"
        self.status = ProviderStatus()
        self._lock = asyncio.Lock()
        self._markets_at = 0.0
        self._instruments: dict[str, Instrument] = {}
        self._page = self._page_limit()

    # ---- markets --------------------------------------------------------------------------

    def _page_limit(self) -> int:
        feats = getattr(self._ex, "features", None) or {}
        lim = (feats.get("spot") or {}).get("fetchOHLCV", {}) or {}
        return int(lim.get("limit") or 300)

    async def _markets(self) -> dict[str, Instrument]:
        if self._instruments and time.monotonic() - self._markets_at < 6 * 3600:
            return self._instruments
        async with self._lock:
            if self._instruments and time.monotonic() - self._markets_at < 6 * 3600:
                return self._instruments
            t0 = time.perf_counter()
            try:
                markets = await self._ex.load_markets(reload=bool(self._instruments))
            except Exception as e:
                self.status.fail(e)
                if self._instruments:  # keep serving the stale list
                    return self._instruments
                raise _err(e) from e
            self.status.ok((time.perf_counter() - t0) * 1000)
            self._instruments = self._to_instruments(markets)
            self._markets_at = time.monotonic()
            log.info("markets loaded", extra={"venue": self.venue, "count": len(self._instruments)})
            return self._instruments

    def _to_instruments(self, markets: dict[str, dict[str, Any]]) -> dict[str, Instrument]:
        tfs = tuple(t.value for t in Timeframe if t.value in (self._ex.timeframes or {}))
        out: dict[str, Instrument] = {}
        for sym, m in markets.items():
            if m.get("active") is False:
                continue
            if m.get("spot"):
                mtype = "spot"
            elif m.get("swap") and m.get("linear"):
                mtype = "perp"
            else:
                continue
            prec = (m.get("precision") or {}).get("price")
            decimals = tick_to_decimals(float(prec)) if prec is not None else None
            product = EXCHANGE_ASSETS.get((self.venue, sym))
            out[sym] = Instrument(
                venue=self.venue,
                symbol=sym,
                name=product.name
                if product
                else crypto_name(m["base"]) + (" perpetual" if mtype == "perp" else ""),
                asset_class=product.asset_class if product else "crypto",
                market_type=mtype,  # type: ignore[arg-type]
                base=m["base"],
                quote=m["quote"],
                exchange=self.venue,
                delayed=False,
                transport=TRANSPORT.get((self.venue, mtype), "relay"),
                timeframes=tfs,
                price_precision=decimals,
                currency=m["quote"],
            )
        return out

    async def instrument(self, symbol: str) -> Instrument:
        inst = (await self._markets()).get(symbol)
        if inst is None:
            raise UnknownSymbol(f"{symbol} is not an active spot or linear-perpetual market on {self.venue}")
        return inst

    async def search(self, query: str, limit: int, *, asset_class: str | None = None) -> list[Instrument]:
        raw = query.strip().upper()
        q = raw.replace("-", "/")
        if not q:
            return []
        insts = (await self._markets()).values()
        scored: list[tuple[float, Instrument]] = []
        compact = q.replace("/", "")
        for i in insts:
            if asset_class and i.asset_class != asset_class:
                continue
            product = EXCHANGE_ASSETS.get((i.venue, i.symbol))
            s = 110 if product and any(raw == a.upper() for a in product.aliases) else _score(i, q, compact)
            if s > 0:
                scored.append((s, i))
        scored.sort(key=lambda x: (-x[0], x[1].symbol))
        return [i for _, i in scored[:limit]]

    # ---- candles ----------------------------------------------------------------------------

    async def _check(self, symbol: str, tf: Timeframe) -> None:
        inst = await self.instrument(symbol)
        if tf.value not in inst.timeframes:
            raise UnsupportedTimeframe(f"{self.venue} does not offer {tf.value} candles")

    async def _fetch_binance_raw(
        self, symbol: str, tf: Timeframe, since: int | None, limit: int
    ) -> list[list[float]]:
        """Binance klines with the taker-buy volume (ccxt's unified OHLCV drops it)."""
        m = self._ex.market(symbol)
        params: dict[str, object] = {"symbol": m["id"], "interval": tf.value, "limit": min(limit, 1000)}
        if since is not None:
            params["startTime"] = int(since)
        linear = bool(m.get("swap") and m.get("linear"))
        call = self._ex.fapiPublicGetKlines if linear else self._ex.publicGetKlines
        return parse_binance_klines(await call(params))

    async def _fetch(self, symbol: str, tf: Timeframe, since: int | None, limit: int) -> list[list[float]]:
        t0 = time.perf_counter()
        try:
            if self.venue == "binance" and hasattr(self._ex, "publicGetKlines"):
                rows = await self._fetch_binance_raw(symbol, tf, since, limit)
                self.status.ok((time.perf_counter() - t0) * 1000)
                return rows
            rows = await self._ex.fetch_ohlcv(symbol, tf.value, since=since, limit=limit)
        except Exception as e:
            self.status.fail(e)
            log.warning(
                "ohlcv fetch failed", extra={"venue": self.venue, "symbol": symbol, "error": type(e).__name__}
            )
            raise _err(e) from e
        self.status.ok((time.perf_counter() - t0) * 1000)
        return [r[:6] for r in rows if len(r) >= 6 and all(x is not None for x in r[:6])]

    async def fetch_range(self, symbol: str, tf: Timeframe, start: int, end: int) -> list[list[float]]:
        await self._check(symbol, tf)
        out: list[list[float]] = []
        since = start
        for _ in range(MAX_PAGES):
            rows = await self._fetch(symbol, tf, since, self._page)
            rows = [r for r in rows if r[0] >= since]
            if not rows:
                break
            out.extend(r for r in rows if r[0] <= end)
            last = int(rows[-1][0])
            if last >= end or len(rows) < max(2, self._page // 4):
                break
            since = last + tf.ms
        return out

    async def fetch_latest(self, symbol: str, tf: Timeframe, n: int) -> list[list[float]]:
        await self._check(symbol, tf)
        return await self._fetch(symbol, tf, None, min(n, self._page))

    def earliest(self, symbol: str, tf: Timeframe, now: int) -> int | None:
        return None

    def session_factor(self, symbol: str) -> float:
        return 1.0

    # ---- quotes, time, derivatives ----------------------------------------------------------

    async def quotes(self, symbols: list[str]) -> dict[str, Quote]:
        if not symbols:
            return {}
        markets = await self._markets()
        wanted = [s for s in symbols if s in markets]
        if not wanted:
            return {}
        t0 = time.perf_counter()
        try:
            if self.venue == "binance":
                # The spot and USD-M ticker endpoints cannot serve a mixed batch.
                replies = await asyncio.gather(
                    *(self._ex.fetch_ticker(symbol) for symbol in wanted), return_exceptions=True
                )
                raw = {
                    symbol: reply for symbol, reply in zip(wanted, replies, strict=True)
                    if not isinstance(reply, BaseException)
                }
                if not raw and isinstance(replies[0], Exception):
                    raise replies[0]
            elif self._ex.has.get("fetchTickers"):
                raw = await self._ex.fetch_tickers(wanted)
            else:
                raw = {s: await self._ex.fetch_ticker(s) for s in wanted}
        except Exception as e:
            self.status.fail(e)
            raise _err(e) from e
        self.status.ok((time.perf_counter() - t0) * 1000)
        out: dict[str, Quote] = {}
        for s, t in raw.items():
            last = t.get("last") or t.get("close")
            if last is None:
                continue
            ref = t.get("open")
            if ref is None and t.get("percentage") is not None:
                ref = float(last) / (1 + float(t["percentage"]) / 100)
            out[s] = Quote(
                venue=self.venue,
                symbol=s,
                last=float(last),
                ref=float(ref) if ref else None,
                high=_f(t.get("high")),
                low=_f(t.get("low")),
                volume_quote=_f(t.get("quoteVolume")),
                ts=int(t.get("timestamp") or now_ms()),
                delayed=False,
            )
        return out

    async def top(self, quote: str = "USDT", n: int = 30) -> list[Quote]:
        """Most-traded spot markets in ``quote`` by 24 h quote volume (one tickers call, cached 30 s)."""
        cached = getattr(self, "_top_cache", None)
        if cached and time.monotonic() - cached[0] < 30 and cached[1] == (quote, n):
            return cached[2]
        markets = await self._markets()
        t0 = time.perf_counter()
        try:
            raw = (
                await self._ex.fetch_tickers(params={"type": "spot"})
                if self.venue == "bybit"
                else await self._ex.fetch_tickers()
            )
        except Exception as e:
            self.status.fail(e)
            raise _err(e) from e
        self.status.ok((time.perf_counter() - t0) * 1000)
        stable = {"USDC", "FDUSD", "TUSD", "USDP", "DAI", "EUR", "USDE", "BUSD"}
        rows = []
        for s, t in raw.items():
            inst = markets.get(s)
            if (
                not inst
                or inst.asset_class != "crypto"
                or inst.market_type != "spot"
                or inst.quote != quote
                or inst.base in stable
            ):
                continue
            if t.get("last") is None or not t.get("quoteVolume"):
                continue
            rows.append(
                Quote(
                    venue=self.venue,
                    symbol=s,
                    last=float(t["last"]),
                    ref=_f(t.get("open")),
                    high=_f(t.get("high")),
                    low=_f(t.get("low")),
                    volume_quote=_f(t.get("quoteVolume")),
                    ts=int(t.get("timestamp") or now_ms()),
                    delayed=False,
                )
            )
        rows.sort(key=lambda q: -(q.volume_quote or 0))
        out = rows[:n]
        self._top_cache = (time.monotonic(), (quote, n), out)
        return out

    async def server_time(self) -> int | None:
        if not self._ex.has.get("fetchTime"):
            return None
        return int(await self._ex.fetch_time())

    async def plan_market(self, symbol: str) -> dict:
        """Active USD-M listing and contemporaneous two-sided executable quote."""
        if self.venue != "binance":
            return {}
        try:
            market=self._ex.market(symbol)
            code=market["id"]
            stamp=now_ms()
            cached=getattr(self,"_plan_listings",None)
            if not cached or not 0<=stamp-cached[0]<60_000:
                listing=await self._ex.fapiPublicGetExchangeInfo()
                cached=(stamp,{x["symbol"]:x for x in listing["symbols"]})
                self._plan_listings=cached
            listing=cached[1][code]
            quote=await self._ex.fapiPublicGetTickerBookTicker({"symbol":code})
            if quote["symbol"]!=code:
                return {}
            bid,ask=float(quote["bidPrice"]),float(quote["askPrice"])
            depth=min(bid*float(quote["bidQty"]),ask*float(quote["askQty"]))
            if not (0<bid<=ask and math.isfinite(depth) and math.isfinite(ask)):
                return {}
            # Never move a venue timestamp backwards. Wait for a small clock lead
            # within the frame deadline, otherwise leave the quote unavailable.
            quote_at = int(quote["time"])
            lead = quote_at - now_ms()
            if lead > 2500:
                return {}
            if lead > 0:
                await asyncio.sleep(lead / 1000)
            if now_ms() < quote_at:
                return {}
            return {"status":listing["status"],"observed":stamp,"listingAt":cached[0],
                    "quoteAt":quote_at,"bid":bid,"ask":ask,"depth":depth,
                    "tick":float(market["precision"]["price"]),"spread":20000*(ask-bid)/(ask+bid)}
        except Exception:
            log.warning("Perpetual market snapshot unavailable for %s",symbol)
            return {}

    async def plan_context(self, symbol: str) -> dict[str, Any]:
        data = await self.derivatives(symbol)
        if not data or data["symbol"] != symbol:
            return {}
        market = self._ex.market(symbol)
        facts = {k: data.get(k) for k in ("funding_rate", "open_interest", "open_interest_ts",
                                           "mark_price", "index_price", "next_funding_time")}
        facts.update(tick=_f(market["precision"].get("price")), lot=_f(market["precision"].get("amount")),
                     multiplier=_f(market.get("contractSize")))
        try:
            ratios = await self._ex.fapiDataGetGlobalLongShortAccountRatio(
                {"symbol": market["id"], "period": "5m", "limit": 2})
            eligible = [row for row in ratios if row["symbol"] == market["id"]
                        and 0 <= now_ms() - int(row["timestamp"]) <= 600_000]
            if eligible:
                last = max(eligible, key=lambda r: int(r["timestamp"]))
                facts.update(long_short=_f(last["longShortRatio"]), ratio_at=int(last["timestamp"]))
        except Exception:
            log.debug("Optional public account ratio unavailable for %s", symbol)
        return facts | {"observed": now_ms()}

    async def derivatives(self, symbol: str) -> dict[str, Any] | None:
        """Funding and open interest for a linear perpetual; ``None`` if the venue has none."""
        markets = await self._markets()
        inst = markets.get(symbol)
        perp = symbol if inst and inst.market_type == "perp" else None
        if perp is None and inst is not None:
            cand = f"{inst.base}/{inst.quote}:{inst.quote}"
            perp = cand if cand in markets else None
        if perp is None:
            return None
        out: dict[str, Any] = {"venue": self.venue, "symbol": perp, "fetched_at": now_ms()}
        try:
            fr = await self._ex.fetch_funding_rate(perp)
            out["funding_rate"] = _f(fr.get("fundingRate"))
            out["next_funding_time"] = fr.get("fundingTimestamp") or fr.get("nextFundingTimestamp")
            out["mark_price"] = _f(fr.get("markPrice"))
            out["index_price"] = _f(fr.get("indexPrice"))
            interval = fr.get("interval")
            out["funding_interval"] = interval
        except Exception as e:  # report partial context rather than failing the whole call
            out["funding_error"] = f"{type(e).__name__}: {str(e)[:160]}"
        if self._ex.has.get("fetchOpenInterest"):
            try:
                oi = await self._ex.fetch_open_interest(perp)
                out["open_interest"] = _f(oi.get("openInterestAmount"))
                out["open_interest_value"] = _f(oi.get("openInterestValue"))
                out["open_interest_ts"] = oi.get("timestamp")
            except Exception as e:
                out["open_interest_error"] = f"{type(e).__name__}: {str(e)[:160]}"
        return out

    async def close(self) -> None:
        await self._ex.close()

    async def paper_funding(self, symbol: str, start: int, end: int) -> list[tuple[int, float, float]] | None:
        """Return a verified contiguous schedule around the paper window, when available."""
        if self.venue != "binance" or not self._ex.has.get("fetchFundingRateHistory"):
            return None
        hour = 3_600_000
        if start - 8 * hour < HOLDOUT_END_MS:
            return None
        raw = []
        cursor, upper = start - 8 * hour, end + 8 * hour
        for _ in range(6):  # 48 daily bars at hourly funding fit within six pages.
            page = await self._ex.fetch_funding_rate_history(symbol, since=cursor, limit=250,
                                                             params={"endTime": upper})
            raw.extend(page)
            if len(page) < 250:
                break
            last = page[-1].get("timestamp")
            if not isinstance(last, int) or last < cursor:
                return None
            cursor = last + 1
        events = []
        for row in raw:
            ts = row.get("timestamp")
            rate, mark = _f(row.get("fundingRate")), _f(row.get("info", {}).get("markPrice"))
            if not isinstance(ts, int) or rate is None or mark is None:
                return None
            if not (abs(rate) < 1 and 0 < mark < float("inf")):
                return None
            normalized = (ts + 500) // hour * hour
            if abs(ts - normalized) > 500:
                return None
            events.append((normalized, rate, mark))
        events.sort()
        if len(events) < 2 or events[0][0] > start or events[-1][0] < end:
            return None
        # Require one constant, supported interval. A change or gap awaits a better receipt.
        gaps = {b[0] - a[0] for a, b in pairwise(events)}
        if len(gaps) != 1 or gaps.pop() not in (hour, 2 * hour, 4 * hour, 8 * hour):
            return None
        return events


def _f(x: Any) -> float | None:
    try:
        return None if x is None else float(x)
    except (TypeError, ValueError):
        return None


def _score(i: Instrument, q: str, compact: str) -> float:
    sym = i.symbol.split(":")[0]
    pair = sym.replace("/", "")
    if i.symbol == q or sym == q:
        s = 100.0
    elif pair == compact:
        s = 95.0
    elif i.base == q:
        s = 80.0
    elif i.base.startswith(q):
        s = 60.0 - (len(i.base) - len(q))
    elif pair.startswith(compact):
        s = 50.0
    elif q in i.name.upper():
        s = 30.0
    else:
        return 0.0
    if i.quote in PREFERRED_QUOTES:
        s += 8 - PREFERRED_QUOTES.index(i.quote)
    if i.market_type == "spot":
        s += 1
    return s
