"""Stage B research primitives. All clock values are UTC minutes."""

from dataclasses import dataclass
from datetime import datetime, timezone
from math import isfinite
from types import MappingProxyType

HOLDS = MappingProxyType({240: 1440, 1440: 7200})
POOL = ("BTCUSDT", "ETHUSDT")
METALS = ("XAUUSDT", "XAGUSDT")
MARKETS = POOL + METALS
NOTICE = 60


def calendar_ready(first, now):
    if first is None or now < first:
        return False
    start = datetime.fromtimestamp(first * 60, timezone.utc)
    try:
        anniversary = start.replace(year=start.year + 2)
    except ValueError:
        anniversary = start.replace(year=start.year + 2, month=3, day=1)
    return now * 60 >= anniversary.timestamp()


def decision_rows(frame):
    """Require both assets. Never let metals affect the pooled denominator."""
    data = frame[frame.market.isin(POOL)].copy()
    if set(data.market) != set(POOL):
        raise ValueError("Need both BTC and ETH")
    return data


@dataclass(frozen=True)
class Point:
    side: int
    extreme_end: int
    confirmed: int
    price: float


@dataclass(frozen=True)
class Snapshot:
    end: int
    atr: float | None
    leg: tuple | None
    event: Point | None
    segment: int


class Structure:
    def __init__(self, minutes):
        if minutes not in HOLDS:
            raise ValueError("unsupported bars")
        self.width = minutes
        self.last = None
        self.segment = 0
        self.reset()

    def reset(self):
        self.prev = None
        self.total = 0.0
        self.n = 0
        self.atr = None
        self.sign = 1
        self.leg = None

    def push(self, t, o, h, l, c, valid):
        if t % self.width or (self.last is not None and t <= self.last):
            raise ValueError("bar order")
        if self.last is not None and t != self.last + self.width:
            self.reset()
            self.segment += 1
        self.last = t
        if (
            valid != self.width
            or not all(isfinite(x) for x in (o, h, l, c))
            or not 0 < l <= min(o, c) <= max(o, c) <= h
        ):
            self.reset()
            self.segment += 1
            return Snapshot(t, None, None, None, self.segment)
        tr = (
            h - l
            if self.prev is None
            else max(h - l, abs(h - self.prev), abs(l - self.prev))
        )
        self.prev = c
        self.n += 1
        if self.n <= 14:
            self.total += tr
            if self.n == 14:
                self.atr = self.total / 14
        else:
            self.atr = (13 * self.atr + tr) / 14
        event = None
        if self.atr is not None:
            price = h if self.sign == 1 else l
            if self.leg is None or self.sign * (price - self.leg[2]) > 0:
                self.leg = (self.sign, t, price)
            if self.atr > 0 and self.sign * (self.leg[2] - c) >= 2 * self.atr:
                event = Point(self.sign, self.leg[1], t, self.leg[2])
                self.sign = -self.sign
                self.leg = None
        return Snapshot(t, self.atr, self.leg, event, self.segment)


@dataclass(frozen=True)
class Slot:
    market: str
    setup: str
    width: int
    call: int
    entry: int
    deadline: int


class Book:
    """Single chronological event stream. Store no future early-exit times."""

    def __init__(self):
        self.clock = -1
        self.slots = {}

    def advance(self, t):
        if t < self.clock:
            raise ValueError("out of order")
        self.clock = t
        self.slots = {k: v for k, v in self.slots.items() if v.deadline > t}

    def request(self, market, setup, width, call):
        if market not in MARKETS or width not in HOLDS or call % width or not setup:
            raise ValueError("invalid request")
        self.advance(call)
        key = (market, setup)
        if key in self.slots:
            return None
        entry = call + NOTICE
        s = Slot(market, setup, width, call, entry, entry + HOLDS[width])
        self.slots[key] = s
        return s

    def close(self, slot, now):
        key = (slot.market, slot.setup)
        if self.slots.get(key) != slot or not slot.entry <= now <= slot.deadline:
            raise ValueError("inactive trade")
        self.advance(now)
        self.slots.pop(key, None)
