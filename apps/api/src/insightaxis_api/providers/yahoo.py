"""Yahoo Finance via yfinance: free, delayed, for personal use. Stocks, ETFs, FX, futures, indices.

yfinance is synchronous, so calls run in worker threads with a small concurrency cap. Yahoo's
intraday history is limited (1m: last ~30 days, 5m-30m: last ~60 days, 1h: last ~730 days).
Bars use Yahoo's own timestamps, which are aligned to the exchange session (e.g. 09:30 New
York), not to UTC multiples of the timeframe.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import pandas as pd

from ..timeframes import Timeframe
from .base import (
    AssetClass,
    Instrument,
    ProviderStatus,
    Quote,
    UnknownSymbol,
    UnsupportedTimeframe,
    UpstreamUnavailable,
    now_ms,
)

log = logging.getLogger(__name__)

DAY = 86_400_000

#: Our timeframe -> (yfinance interval, history depth Yahoo serves, max span per request).
INTERVALS: dict[Timeframe, tuple[str, int, int]] = {
    Timeframe.M1: ("1m", 29 * DAY, 7 * DAY),
    Timeframe.M5: ("5m", 59 * DAY, 59 * DAY),
    Timeframe.M15: ("15m", 59 * DAY, 59 * DAY),
    Timeframe.M30: ("30m", 59 * DAY, 59 * DAY),
    Timeframe.H1: ("60m", 729 * DAY, 729 * DAY),
    Timeframe.D1: ("1d", 60 * 365 * DAY, 60 * 365 * DAY),
}
TIMEFRAMES = tuple(tf.value for tf in INTERVALS)

QUOTE_TYPES: dict[str, AssetClass] = {
    "EQUITY": "equity",
    "ETF": "etf",
    "MUTUALFUND": "fund",
    "CURRENCY": "forex",
    "FUTURE": "commodity",
    "INDEX": "index",
}

#: Wall-clock time per bar relative to a 24/7 market, used to size history requests.
SESSION_FACTOR: dict[AssetClass, float] = {
    "equity": 6.5 / 24 * 5 / 7,
    "etf": 6.5 / 24 * 5 / 7,
    "fund": 1 / 24 * 5 / 7,
    "index": 6.5 / 24 * 5 / 7,
    "forex": 5 / 7,
    "commodity": 23 / 24 * 5 / 7,
}


@dataclass
class _Meta:
    inst: Instrument
    session: tuple[int, int] | None  # current regular session [start, end] in epoch ms
    fetched: float
    trading_periods: tuple[tuple[int, int], ...] = ()


def _ms_index(df: pd.DataFrame) -> list[int]:
    idx = df.index
    if idx.tz is None:
        idx = idx.tz_localize("UTC")
    return [int(x) for x in idx.tz_convert("UTC").as_unit("ms").asi8]


def frame_to_rows(df: pd.DataFrame, tf: Timeframe) -> list[list[float]]:
    """yfinance DataFrame -> [ts, o, h, l, c, v] rows; NaN rows and off-grid trailing rows dropped."""
    if df is None or df.empty:
        return []
    ts = _ms_index(df)
    rows: list[list[float]] = []
    for t, (o, h, lo, c, v) in zip(
        ts, df[["Open", "High", "Low", "Close", "Volume"]].itertuples(index=False), strict=True
    ):
        if any(pd.isna(x) for x in (o, h, lo, c)):
            continue
        rows.append([t, float(o), float(h), float(lo), float(c), 0.0 if pd.isna(v) else float(v)])
    # Yahoo sometimes appends a "live" row stamped with the last trade time instead of the bar
    # open. Intraday bars sit on a fixed grid, so a last row off that grid is dropped.
    if tf != Timeframe.D1 and len(rows) >= 2 and (rows[-1][0] - rows[-2][0]) % tf.ms != 0:
        rows.pop()
    rows.sort(key=lambda r: r[0])
    dedup: dict[int, list[float]] = {int(r[0]): r for r in rows}
    return [dedup[k] for k in sorted(dedup)]


class YahooProvider:
    venue = "yahoo"
    source = "yfinance"
    asset_classes: tuple[AssetClass, ...] = ("equity", "etf", "fund", "forex", "commodity", "index")
    #: Delayed feed: treat a bar as final only well after its bucket ends.
    settle_ms = 90_000
    #: Yahoo's free data can lag the market; never mark the most recent 30 minutes as covered.
    coverage_lag_ms = 30 * 60_000

    def __init__(self, *, max_concurrency: int = 4, yf_module: Any | None = None) -> None:
        if yf_module is None:
            import yfinance as yf_module
        self._yf = yf_module
        self.status = ProviderStatus()
        self._sem = asyncio.Semaphore(max_concurrency)
        self._meta: dict[str, _Meta] = {}
        self._quote_cache: dict[str, tuple[float, Quote]] = {}

    async def _call(self, fn: Any, *args: Any, **kw: Any) -> Any:
        async with self._sem:
            t0 = time.perf_counter()
            try:
                out = await asyncio.to_thread(fn, *args, **kw)
            except Exception as e:
                self.status.fail(e)
                raise UpstreamUnavailable(f"yfinance: {type(e).__name__}: {str(e)[:160]}") from e
            self.status.ok((time.perf_counter() - t0) * 1000)
            return out

    # ---- instruments ------------------------------------------------------------------------

    def _instrument_from(
        self, symbol: str, md: dict[str, Any], fallback_type: str | None = None
    ) -> Instrument:
        qtype = (md.get("instrumentType") or fallback_type or "").upper()
        ac = QUOTE_TYPES.get(qtype, "other")
        name = md.get("longName") or md.get("shortName") or symbol
        cur = md.get("currency")
        base, quote = symbol, cur or ""
        if ac == "forex" and symbol.endswith("=X") and len(symbol) >= 8:
            base, quote = symbol[:3], symbol[3:6]
        return Instrument(
            venue=self.venue,
            symbol=symbol,
            name=str(name),
            asset_class=ac,
            market_type="future" if qtype == "FUTURE" else "cash",
            base=base,
            quote=quote,
            exchange=str(md.get("fullExchangeName") or md.get("exchangeName") or ""),
            delayed=True,
            transport="poll",
            timeframes=TIMEFRAMES,
            price_precision=md.get("priceHint"),
            currency=cur,
            timezone=md.get("exchangeTimezoneName"),
        )

    @staticmethod
    def _session(md: dict[str, Any]) -> tuple[int, int] | None:
        reg = (md.get("currentTradingPeriod") or {}).get("regular") or {}
        s, e = reg.get("start"), reg.get("end")
        if s is None or e is None:
            return None

        def conv(x: Any) -> int:
            return int(x) * 1000 if isinstance(x, (int, float)) else int(pd.Timestamp(x).timestamp() * 1000)

        return conv(s), conv(e)

    def _remember(self, symbol: str, md: dict[str, Any]) -> _Meta:
        periods = md.get("tradingPeriods")
        sessions: list[tuple[int, int]] = []
        if isinstance(periods, pd.DataFrame) and {"start", "end"} <= set(periods.columns):
            for start, end in periods[["start", "end"]].itertuples(index=False, name=None):
                if pd.notna(start) and pd.notna(end):
                    sessions.append(
                        (
                            int(pd.Timestamp(start).timestamp() * 1000),
                            int(pd.Timestamp(end).timestamp() * 1000),
                        )
                    )
        m = _Meta(
            self._instrument_from(symbol, md), self._session(md), time.monotonic(), tuple(sorted(sessions))
        )
        self._meta[symbol] = m
        return m

    async def instrument(self, symbol: str) -> Instrument:
        m = self._meta.get(symbol)
        if m and time.monotonic() - m.fetched < 12 * 3600:
            return m.inst

        def probe() -> tuple[pd.DataFrame, dict[str, Any]]:
            t = self._yf.Ticker(symbol)
            df = t.history(period="5d", interval="1d", auto_adjust=False)
            return df, (t.history_metadata or {})

        df, md = await self._call(probe)
        if df is None or df.empty or not md:
            raise UnknownSymbol(f"Yahoo Finance has no data for {symbol}")
        return self._remember(symbol, md).inst

    async def search(self, query: str, limit: int, *, asset_class: str | None = None) -> list[Instrument]:
        q = query.strip()
        if len(q) < 1:
            return []
        res = await self._call(
            lambda: self._yf.Search(q, max_results=20 if asset_class else min(limit, 20), news_count=0).quotes
        )
        out: list[Instrument] = []
        for r in res or []:
            sym = r.get("symbol")
            qtype = (r.get("quoteType") or "").upper()
            if not sym or qtype not in QUOTE_TYPES:
                continue  # crypto comes from exchanges, not Yahoo
            md = {
                "instrumentType": qtype,
                "longName": r.get("longname") or r.get("shortname"),
                "exchangeName": r.get("exchange"),
                "fullExchangeName": r.get("exchDisp"),
            }
            inst = self._instrument_from(str(sym).upper(), md)
            if asset_class is None or inst.asset_class == asset_class:
                out.append(inst)
        return out[:limit]

    def session_factor(self, symbol: str) -> float:
        m = self._meta.get(symbol)
        return SESSION_FACTOR.get(m.inst.asset_class, 0.3) if m else 0.3

    def earliest(self, symbol: str, tf: Timeframe, now: int) -> int | None:
        spec = INTERVALS.get(tf)
        return None if spec is None else now - spec[1]

    def regular_session(self, symbol: str) -> tuple[int, int] | None:
        meta = self._meta.get(symbol)
        return meta.session if meta else None

    def trading_periods(self, symbol: str) -> tuple[tuple[int, int], ...]:
        meta = self._meta.get(symbol)
        return meta.trading_periods if meta else ()

    def market_open(self, symbol: str, now: int) -> bool | None:
        session = self.regular_session(symbol)
        return session[0] <= now < session[1] if session else None

    # ---- candles ----------------------------------------------------------------------------

    def _spec(self, tf: Timeframe) -> tuple[str, int, int]:
        spec = INTERVALS.get(tf)
        if spec is None:
            raise UnsupportedTimeframe(f"Yahoo Finance does not offer {tf.value} bars")
        return spec

    async def _history(self, symbol: str, tf: Timeframe, **kw: Any) -> list[list[float]]:
        interval = self._spec(tf)[0]

        def go() -> tuple[pd.DataFrame, dict[str, Any]]:
            t = self._yf.Ticker(symbol)
            df = t.history(interval=interval, auto_adjust=False, prepost=False, **kw)
            return df, (t.history_metadata or {})

        df, md = await self._call(go)
        if md:
            self._remember(symbol, md)
        return frame_to_rows(df, tf)

    async def fetch_range(self, symbol: str, tf: Timeframe, start: int, end: int) -> list[list[float]]:
        _, depth, span = self._spec(tf)
        now = now_ms()
        start = max(start, now - depth)
        out: list[list[float]] = []
        cur = start
        while cur <= end:
            stop = min(end + tf.ms, cur + span)
            rows = await self._history(
                symbol,
                tf,
                start=datetime.fromtimestamp(cur / 1000, UTC),
                end=datetime.fromtimestamp(stop / 1000, UTC),
            )
            out.extend(r for r in rows if cur <= r[0] <= end)
            cur = stop
        return out

    async def fetch_latest(self, symbol: str, tf: Timeframe, n: int) -> list[list[float]]:
        period = {"1m": "2d", "5m": "5d", "15m": "5d", "30m": "1mo", "60m": "1mo", "1d": "3mo"}[
            self._spec(tf)[0]
        ]
        rows = await self._history(symbol, tf, period=period)
        return rows[-n:]

    # ---- quotes / time ----------------------------------------------------------------------

    async def quotes(self, symbols: list[str]) -> dict[str, Quote]:
        now = time.monotonic()
        out: dict[str, Quote] = {}
        todo = []
        for s in symbols:
            hit = self._quote_cache.get(s)
            if hit and now - hit[0] < 20:
                out[s] = hit[1]
            else:
                todo.append(s)

        def one(sym: str) -> Quote | None:
            fi = self._yf.Ticker(sym).fast_info
            last = fi.get("lastPrice")
            if last is None:
                return None
            return Quote(
                venue=self.venue,
                symbol=sym,
                last=float(last),
                ref=_f(fi.get("previousClose")),
                high=_f(fi.get("dayHigh")),
                low=_f(fi.get("dayLow")),
                volume_quote=None,
                ts=now_ms(),
                delayed=True,
            )

        results = await asyncio.gather(*(self._call(one, s) for s in todo), return_exceptions=True)
        for s, r in zip(todo, results, strict=True):
            if isinstance(r, Quote):
                self._quote_cache[s] = (now, r)
                out[s] = r
        return out

    async def server_time(self) -> int | None:
        return None

    async def close(self) -> None:
        return None


def _f(x: Any) -> float | None:
    try:
        return None if x is None or pd.isna(x) else float(x)
    except (TypeError, ValueError):
        return None
