"""Relay hub and WebSocket gateway: the backend fan-out used when a venue cannot be reached
from the browser (or only has a delayed REST source). One source per stream, shared by every
subscribed client; sources stop after a linger period with no subscribers.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError

from .. import wire_json
from ..config import Settings
from ..market_scope import active_market
from ..middleware import TokenBucketLimiter
from ..models import Symbol, Venue
from ..providers.base import Provider, UnknownSymbol, UnsupportedTimeframe, now_ms
from ..timeframes import Timeframe
from .sources import PollSource, Source, TradeSource

log = logging.getLogger("insightaxis.relay")

QUEUE_MAX = 2000


class Subscribe(BaseModel, extra="forbid", strict=True):
    op: Literal["subscribe"]
    venue: Venue
    symbol: Symbol
    tf: Timeframe = Field(strict=False)


class Unsubscribe(BaseModel, extra="forbid", strict=True):
    op: Literal["unsubscribe"]
    id: str


class Ping(BaseModel, extra="forbid", strict=True):
    op: Literal["ping"]
    t: float


def stream_id(venue: str, symbol: str, tf: str) -> str:
    return f"{venue}:{symbol}:{tf}"


@dataclass(eq=False)
class Client:
    ws: WebSocket
    queue: asyncio.Queue[bytes] = field(default_factory=lambda: asyncio.Queue(QUEUE_MAX))
    streams: set[str] = field(default_factory=set)
    dropped: int = 0

    def push(self, msg: dict[str, Any]) -> bool:
        """Queue a message. Under back-pressure forming updates are dropped first; if even a
        close cannot be queued the client is too slow and must reconnect (returns False)."""
        if self.queue.full():
            if msg.get("kind") == "forming":
                self.dropped += 1
                return True
            return False
        self.queue.put_nowait(wire_json.dumps(msg))
        return True


@dataclass
class _Entry:
    source: Source
    clients: set[Client] = field(default_factory=set)
    linger: asyncio.Task[None] | None = None


class RelayHub:
    def __init__(self, providers: dict[str, Provider], settings: Settings, pro_factory: Any = None) -> None:
        self.providers = providers
        self.settings = settings
        self._pro_factory = pro_factory or _default_pro
        self._pro: dict[str, Any] = {}
        self._entries: dict[str, _Entry] = {}
        self.clients: set[Client] = set()

    def stats(self) -> dict[str, Any]:
        return {
            "clients": len(self.clients),
            "streams": {
                k: {
                    "subscribers": len(e.clients),
                    "transport": e.source.transport,
                    "state": (e.source.last_status or {}).get("state"),
                }
                for k, e in self._entries.items()
            },
        }

    def _make_source(self, sid: str, p: Provider, symbol: str, tf: Timeframe) -> Source:
        if p.venue == "yahoo":
            return PollSource(
                sid,
                p,
                symbol,
                tf,
                lambda m: self._fanout(sid, m),
                interval_s=self.settings.relay_poll_seconds,
            )
        pro = self._pro.get(p.venue)
        if pro is None:
            pro = self._pro[p.venue] = self._pro_factory(p.venue)
        return TradeSource(sid, p, symbol, tf, lambda m: self._fanout(sid, m), pro=pro)

    def _fanout(self, sid: str, msg: dict[str, Any]) -> None:
        e = self._entries.get(sid)
        if not e:
            return
        for c in list(e.clients):
            if not c.push(msg):
                log.warning("dropping slow relay client", extra={"stream": sid})
                self._detach(c, sid)
                asyncio.get_running_loop().create_task(_close(c.ws, 1013, "too slow; reconnect"))

    async def subscribe(self, c: Client, sub: Subscribe) -> str:
        if not active_market(sub.venue, sub.symbol):
            raise UnknownSymbol("Market is outside the active roster")
        p = self.providers.get(sub.venue)
        if p is None:
            raise UnknownSymbol(f"venue {sub.venue} is not enabled")
        inst = await p.instrument(sub.symbol)
        if sub.tf.value not in inst.timeframes:
            raise UnsupportedTimeframe(f"{sub.venue} does not offer {sub.tf.value} bars for {sub.symbol}")
        sid = stream_id(sub.venue, sub.symbol, sub.tf.value)
        if sid in c.streams:
            return sid
        if len(c.streams) >= self.settings.relay_max_streams_per_client:
            raise ValueError(
                f"at most {self.settings.relay_max_streams_per_client} relay streams per connection"
            )
        e = self._entries.get(sid)
        if e is None:
            e = _Entry(self._make_source(sid, p, sub.symbol, sub.tf))
            self._entries[sid] = e
            e.source.start()
            log.info("relay stream started", extra={"stream": sid, "transport": e.source.transport})
        if e.linger:
            e.linger.cancel()
            e.linger = None
        e.clients.add(c)
        c.streams.add(sid)
        for m in e.source.snapshot():
            c.push(m)
        return sid

    def _detach(self, c: Client, sid: str) -> None:
        c.streams.discard(sid)
        e = self._entries.get(sid)
        if not e:
            return
        e.clients.discard(c)
        if not e.clients and e.linger is None:
            e.linger = asyncio.get_running_loop().create_task(self._linger_stop(sid))

    async def _linger_stop(self, sid: str) -> None:
        await asyncio.sleep(self.settings.relay_linger_seconds)
        e = self._entries.get(sid)
        if e and not e.clients:
            self._entries.pop(sid, None)
            await e.source.stop()
            log.info("relay stream stopped", extra={"stream": sid})

    def unsubscribe(self, c: Client, sid: str) -> None:
        self._detach(c, sid)

    def disconnect(self, c: Client) -> None:
        for sid in list(c.streams):
            self._detach(c, sid)
        self.clients.discard(c)

    async def close(self) -> None:
        for e in list(self._entries.values()):
            if e.linger:
                e.linger.cancel()
            await e.source.stop()
        self._entries.clear()
        for pro in self._pro.values():
            with contextlib.suppress(Exception):
                await pro.close()

    # ---- WebSocket endpoint --------------------------------------------------------------

    async def serve(self, ws: WebSocket) -> None:
        origin = ws.headers.get("origin")
        if origin not in self.settings.cors_origins:
            # WebSockets bypass CORS, so the Origin check is the browser-side gate.
            await ws.close(code=4403, reason="origin not allowed")
            return
        peer = ws.client.host if ws.client else "unknown"
        peers = sum(1 for client in self.clients if client.ws.client and client.ws.client.host == peer)
        if peers >= 4 or len(self.clients) >= self.settings.relay_max_clients:
            await ws.close(code=1013, reason="relay is full")
            return
        await ws.accept()
        c = Client(ws)
        self.clients.add(c)
        messages = TokenBucketLimiter(120, 12)
        writer = asyncio.create_task(self._writer(c))
        try:
            c.push(
                {
                    "type": "hello",
                    "srv_ts": now_ms(),
                    "max_streams": self.settings.relay_max_streams_per_client,
                }
            )
            while True:
                raw = await asyncio.wait_for(ws.receive_text(), 90)
                if messages.take(peer):
                    await _close(ws, 1008, "rate limit")
                    break
                if len(raw) > 4096:
                    c.push({"type": "error", "message": "message too large"})
                    continue
                await self._handle(c, raw)
        except (TimeoutError, KeyError):
            await _close(ws, 1008, "invalid or idle connection")
        except WebSocketDisconnect:
            pass
        finally:
            self.disconnect(c)
            writer.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await writer

    async def _handle(self, c: Client, raw: str) -> None:
        try:
            data = wire_json.loads(raw)
            op = data.get("op") if isinstance(data, dict) else None
            if op == "ping":
                p = Ping.model_validate(data)
                c.push({"type": "pong", "t": p.t, "srv_ts": now_ms()})
            elif op == "subscribe":
                sub = Subscribe.model_validate(data)
                try:
                    sid = await self.subscribe(c, sub)
                    c.push({"type": "subscribed", "id": sid})
                except (UnknownSymbol, UnsupportedTimeframe, ValueError):
                    sid = stream_id(sub.venue, sub.symbol, sub.tf.value)
                    c.push({"type": "error", "id": sid, "message": "stream unavailable"})
            elif op == "unsubscribe":
                self.unsubscribe(c, Unsubscribe.model_validate(data).id)
            else:
                c.push({"type": "error", "message": "unknown op"})
        except (wire_json.JSONDecodeError, ValidationError):
            c.push({"type": "error", "message": "invalid message"})

    async def _writer(self, c: Client) -> None:
        while True:
            msg = await c.queue.get()
            try:
                await asyncio.wait_for(c.ws.send_text(msg.decode()), 5)
            except TimeoutError:
                await _close(c.ws, 1013, "slow consumer")
                return


def _default_pro(venue: str) -> Any:
    import ccxt.pro as ccxtpro

    from ..outbound import ExchangeTransport

    class GuardedExchange(ExchangeTransport, getattr(ccxtpro, venue)):
        pass

    return GuardedExchange(
        {
            "enableRateLimit": True,
            "aiohttp_trust_env": False,
            "options": {"include_OS_certificates": True},
        }
    )


async def _close(ws: WebSocket, code: int, reason: str) -> None:
    with contextlib.suppress(Exception):
        await ws.close(code=code, reason=reason)
