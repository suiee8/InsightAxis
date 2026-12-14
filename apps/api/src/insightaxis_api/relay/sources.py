"""Live sources for the relay. Each produces bar events for one (venue, symbol, timeframe)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import random
from collections.abc import Callable
from typing import Any

from ..providers.base import Provider, now_ms
from ..timeframes import Timeframe
from .livebar import BarEvent, LiveBar, TradeBarAssembler, same

log = logging.getLogger(__name__)

Emit = Callable[[dict[str, Any]], None]


def bar_msg(stream: str, ev: BarEvent, src_ts: int | None) -> dict[str, Any]:
    return {
        "type": "bar",
        "id": stream,
        "kind": ev.kind,
        "bar": ev.bar.row() if ev.bar else None,
        "final": ev.final,
        "src_ts": src_ts,
        "srv_ts": now_ms(),
    }


class Source:
    """Base: owns a background task and fans messages out through ``emit``."""

    transport = "relay"

    def __init__(self, stream: str, provider: Provider, symbol: str, tf: Timeframe, emit: Emit) -> None:
        self.stream = stream
        self.p = provider
        self.symbol = symbol
        self.tf = tf
        self.emit = emit
        self.delayed = provider.venue == "yahoo"
        self._task: asyncio.Task[None] | None = None
        self.last_status: dict[str, Any] | None = None
        #: Latest message per bar time (at most 3), replayed to late subscribers.
        self.recent: dict[int, dict[str, Any]] = {}

    def start(self) -> None:
        self._task = asyncio.create_task(self._guarded(), name=f"relay:{self.stream}")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    def status(self, state: str, detail: str = "") -> None:
        msg = {
            "type": "status",
            "id": self.stream,
            "state": state,
            "transport": self.transport,
            "delayed": self.delayed,
            "detail": detail,
            "srv_ts": now_ms(),
        }
        if self.last_status and {k: v for k, v in self.last_status.items() if k != "srv_ts"} == {
            k: v for k, v in msg.items() if k != "srv_ts"
        }:
            return
        self.last_status = msg
        self.emit(msg)

    def send(self, events: list[BarEvent], src_ts: int | None) -> None:
        for ev in events:
            if ev.kind == "resync":
                self.emit({"type": "resync", "id": self.stream, "reason": ev.reason, "srv_ts": now_ms()})
                continue
            msg = bar_msg(self.stream, ev, src_ts)
            if ev.bar:
                self.recent[ev.bar.t] = msg
                while len(self.recent) > 3:
                    self.recent.pop(min(self.recent))
            self.emit(msg)

    def snapshot(self) -> list[dict[str, Any]]:
        """Messages a new subscriber needs to catch up: status, then recent bars in order."""
        out = [self.recent[t] for t in sorted(self.recent)]
        return ([self.last_status] if self.last_status else []) + out

    async def _guarded(self) -> None:
        attempt = 0
        while True:
            try:
                await self.run()
                attempt = 0
            except asyncio.CancelledError:
                raise
            except Exception as e:
                attempt += 1
                delay = min(30.0, 0.5 * 2**min(attempt, 6)) * (0.5 + random.random() / 2)  # noqa: S311
                self.status("reconnecting", f"{type(e).__name__}: {str(e)[:160]}; retry in {delay:.1f} s")
                log.warning("relay source error", extra={"stream": self.stream, "error": str(e)[:200]})
                await asyncio.sleep(delay)

    async def run(self) -> None:  # pragma: no cover - abstract
        raise NotImplementedError


class PollSource(Source):
    """Polls the provider's latest bars. Used for delayed REST-only providers (Yahoo)."""

    transport = "poll"

    def __init__(self, *a: Any, interval_s: float, **kw: Any) -> None:
        super().__init__(*a, **kw)
        self.interval_s = interval_s
        self._seen: dict[int, LiveBar] = {}
        self._finals: set[int] = set()

    def diff(self, rows: list[list[float]], now: int) -> list[BarEvent]:
        """Events for what changed since the previous poll."""
        events: list[BarEvent] = []
        for r in rows:
            b = LiveBar.of(r)
            final = b.t + self.tf.ms + self.p.settle_ms <= now
            old = self._seen.get(b.t)
            unchanged = old is not None and same(old, b)
            if final:
                if b.t in self._finals and unchanged:
                    continue
                events.append(BarEvent("amend" if b.t in self._finals else "close", b, final=True))
                self._finals.add(b.t)
            elif not unchanged:
                events.append(BarEvent("forming", b))
            self._seen[b.t] = b
        # Bound memory by count, not time: after a market close the newest bars can be days old.
        for t in sorted(self._seen)[:-10]:
            self._seen.pop(t, None)
            self._finals.discard(t)
        return events

    async def run(self) -> None:
        while True:
            rows = await self.p.fetch_latest(self.symbol, self.tf, 3)
            now = now_ms()
            self.send(self.diff(rows, now), None)
            market_open = getattr(self.p, "market_open", lambda *_: None)(self.symbol, now)
            if market_open is False:
                self.status("closed", "Market closed. Showing the last session.")
            elif not rows:
                self.status("stale", "The delayed feed returned no current bars.")
            else:
                self.status("live", f"Polled every {self.interval_s:.0f} s from a free, delayed source.")
            await asyncio.sleep(self.interval_s)


class TradeSource(Source):
    """Streams trades with ccxt.pro and assembles bars; REST reconciles each close."""

    transport = "relay"

    def __init__(self, *a: Any, pro: Any, **kw: Any) -> None:
        super().__init__(*a, **kw)
        self.pro = pro

    async def run(self) -> None:
        """One session; returns (and is restarted by ``_guarded``) after a resync."""
        asm = TradeBarAssembler(self.tf.ms)
        self.status("connecting")
        # Start the trade stream first so nothing is missed while the REST seed loads.
        # A silent upstream can leave the downstream socket healthy indefinitely.
        async def next_trades():
            async with asyncio.timeout(45):
                return await self.pro.watch_trades(self.symbol)

        buffered = list(await next_trades())
        rows = await self.p.fetch_latest(self.symbol, self.tf, 3)
        cut = max((int(t["timestamp"]) for t in buffered if t.get("timestamp") is not None), default=-1)
        asm.seed(rows, now_ms(), self.p.settle_ms, cut)
        seed_events = []
        if asm.last_closed:
            seed_events.append(BarEvent("close", asm.last_closed, final=asm.last_final))
        if asm.forming:
            seed_events.append(BarEvent("forming", asm.forming))
        self.send(seed_events, None)
        self.status("waiting", "History loaded. Waiting for an exchange update.")
        tasks: set[asyncio.Task[None]] = set()

        def reconcile_later() -> None:
            async def go() -> None:
                await asyncio.sleep(self.p.settle_ms / 1000 + 0.5)
                rows = await self.p.fetch_latest(self.symbol, self.tf, 3)
                self.send(asm.reconcile(rows, now_ms(), self.p.settle_ms), None)

            t = asyncio.create_task(go())
            tasks.add(t)
            t.add_done_callback(tasks.discard)

        async def clock() -> None:
            while True:
                await asyncio.sleep(1)
                evs = asm.on_clock(now_ms())
                if evs:
                    self.send(evs, None)
                    reconcile_later()

        tick = asyncio.create_task(clock())
        try:
            while True:
                trades = await next_trades()
                events: list[BarEvent] = []
                src: int | None = None
                for t in trades:
                    if t.get("timestamp") is None:
                        continue
                    src = int(t["timestamp"])
                    events.extend(asm.on_trade(src, float(t["price"]), float(t["amount"])))
                if not events:
                    continue
                if any(e.kind == "resync" for e in events):
                    self.send([e for e in events if e.kind == "resync"], src)
                    return
                self.send(coalesce(events), src)
                self.status("live", "Exchange trade stream through the backend relay.")
                if any(e.kind == "close" for e in events):
                    reconcile_later()
        finally:
            tick.cancel()
            for t in list(tasks):
                t.cancel()


def coalesce(events: list[BarEvent]) -> list[BarEvent]:
    """Keep every close and amend in order; keep only the last forming update of a batch."""
    out = [e for e in events if e.kind != "forming"]
    forming = [e for e in events if e.kind == "forming"]
    if forming:
        out.append(forming[-1])
    return out
