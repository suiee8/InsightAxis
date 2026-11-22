"""Clock-skew monitor: estimates each exchange's clock offset from this server (NTP-style)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from dataclasses import asdict, dataclass

from .providers.base import Provider, now_ms

log = logging.getLogger(__name__)

SKEW_WARN_MS = 1000


@dataclass
class ClockSample:
    venue: str
    #: exchange clock minus server clock, ms (positive: the exchange is ahead).
    offset_ms: float
    rtt_ms: float
    measured_at: int

    def to_dict(self) -> dict[str, object]:
        d = asdict(self)
        d["skewed"] = abs(self.offset_ms) > SKEW_WARN_MS
        return d


def estimate(t0: float, server: float, t1: float) -> tuple[float, float]:
    """Offset assuming symmetric latency: server - midpoint(t0, t1). Returns (offset, rtt)."""
    return server - (t0 + t1) / 2, t1 - t0


class ClockMonitor:
    def __init__(self, providers: dict[str, Provider], interval_s: float = 300.0) -> None:
        self.providers = providers
        self.interval_s = interval_s
        self.samples: dict[str, ClockSample] = {}
        self._task: asyncio.Task[None] | None = None

    async def measure(self, venue: str, p: Provider) -> ClockSample | None:
        best: ClockSample | None = None
        for _ in range(3):  # keep the lowest-RTT sample
            t0 = time.time() * 1000
            try:
                st = await asyncio.wait_for(p.server_time(), 8)
            except Exception as e:
                log.debug("clock probe failed", extra={"venue": venue, "error": str(e)[:120]})
                return best
            t1 = time.time() * 1000
            if st is None:
                return None
            off, rtt = estimate(t0, float(st), t1)
            if best is None or rtt < best.rtt_ms:
                best = ClockSample(venue, round(off, 1), round(rtt, 1), now_ms())
        return best

    async def refresh(self) -> None:
        results = await asyncio.gather(*(self.measure(v, p) for v, p in self.providers.items()))
        for s in results:
            if s is None:
                continue
            self.samples[s.venue] = s
            if abs(s.offset_ms) > SKEW_WARN_MS:
                log.warning("clock skew", extra={"venue": s.venue, "offset_ms": s.offset_ms})

    async def _loop(self) -> None:
        while True:
            await self.refresh()
            await asyncio.sleep(self.interval_s)

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop(), name="clock-monitor")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None
