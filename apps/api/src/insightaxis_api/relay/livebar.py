"""Trade-driven bar assembly for the relay (Python twin of the web worker's LiveBarAssembler).

The relay has no kline stream with a trade cut-off, so the forming bar is built from trades
(seeded from a REST snapshot), closed provisionally on rollover, and confirmed or amended by
a REST read once the bucket has settled.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Literal

MAX_GAP_BARS = 300


@dataclass(frozen=True)
class LiveBar:
    t: int
    o: float
    h: float
    l: float  # noqa: E741
    c: float
    v: float

    def row(self) -> list[float]:
        return [self.t, self.o, self.h, self.l, self.c, self.v]

    @staticmethod
    def of(row: list[float]) -> LiveBar:
        return LiveBar(int(row[0]), float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[5]))


Kind = Literal["forming", "close", "amend", "resync"]


@dataclass(frozen=True)
class BarEvent:
    kind: Kind
    bar: LiveBar | None
    final: bool = False
    reason: str = ""


def _near(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-12 * max(1.0, abs(a), abs(b))


def same(a: LiveBar, b: LiveBar) -> bool:
    return a.t == b.t and all(_near(x, y) for x, y in zip(a.row()[1:], b.row()[1:], strict=True))


class TradeBarAssembler:
    def __init__(self, tf_ms: int) -> None:
        self.tf_ms = tf_ms
        self.forming: LiveBar | None = None
        self.last_closed: LiveBar | None = None
        self.last_final = False
        #: Trades with timestamp <= cut are assumed to be inside the REST snapshot already.
        self.cut = -1

    def bucket(self, ts: int) -> int:
        return ts - ts % self.tf_ms

    def seed(self, rows: list[list[float]], now: int, settle_ms: int, cut_ts: int) -> None:
        """Seed from REST rows (ascending). Rows whose bucket has not ended stay forming."""
        self.forming = None
        self.last_closed = None
        self.last_final = False
        self.cut = cut_ts
        for r in rows:
            b = LiveBar.of(r)
            if b.t + self.tf_ms + settle_ms <= now:
                self.last_closed, self.last_final = b, True
            elif b.t + self.tf_ms <= now:
                self.last_closed, self.last_final = b, False
            else:
                self.forming = b

    def on_trade(self, ts: int, price: float, amount: float) -> list[BarEvent]:
        b = self.bucket(ts)
        if self.forming and b == self.forming.t:
            if ts <= self.cut:
                return []
            f = self.forming
            self.forming = replace(f, h=max(f.h, price), l=min(f.l, price), c=price, v=f.v + amount)
            return [BarEvent("forming", self.forming)]
        current = self.forming.t if self.forming else (self.last_closed.t if self.last_closed else None)
        if current is not None and b <= current:
            return []  # late trade for a bar already closed; REST reconciliation settles it
        out = self._roll_to(b)
        if out and out[-1].kind == "resync":
            return out
        self.forming = LiveBar(b, price, price, price, price, amount)
        out.append(BarEvent("forming", self.forming))
        return out

    def on_clock(self, now: int) -> list[BarEvent]:
        """Close the forming bar when its bucket has ended even if no new trade arrived."""
        if self.forming and self.forming.t + self.tf_ms <= now:
            return self._roll_to(self.bucket(now))
        return []

    def reconcile(self, rows: list[list[float]], now: int, settle_ms: int) -> list[BarEvent]:
        """Apply authoritative REST rows: amend provisional closes that differ, mark them final."""
        out: list[BarEvent] = []
        for r in rows:
            b = LiveBar.of(r)
            if b.t + self.tf_ms + settle_ms > now:
                continue
            if self.last_closed and b.t == self.last_closed.t and not self.last_final:
                if not same(b, self.last_closed):
                    out.append(BarEvent("amend", b, final=True))
                self.last_closed, self.last_final = b, True
        return out

    def _roll_to(self, t: int) -> list[BarEvent]:
        out: list[BarEvent] = []
        prev: LiveBar | None = None
        if self.forming:
            prev = self.forming
            self.last_closed, self.last_final = prev, False
            out.append(BarEvent("close", prev))
            self.forming = None
        elif self.last_closed:
            prev = self.last_closed
        if prev is None:
            return out
        missing = (t - prev.t) // self.tf_ms - 1
        if missing > MAX_GAP_BARS:
            out.append(BarEvent("resync", None, reason=f"{missing} buckets missing"))
            return out
        g = prev.t + self.tf_ms
        while g < t:
            flat = LiveBar(g, prev.c, prev.c, prev.c, prev.c, 0.0)
            self.last_closed, self.last_final = flat, False
            out.append(BarEvent("close", flat))
            g += self.tf_ms
        return out
