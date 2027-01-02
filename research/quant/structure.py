"""Immutable confirmed events and competing, expiring structural hypotheses."""

from dataclasses import dataclass
from itertools import pairwise
from math import exp, isfinite

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Pivot:
    i: int
    pivot_time: int
    confirmation_time: int
    price: float
    kind: int  # +1 high, -1 low
    momentum: float
    importance: float


class Reversals:
    def __init__(self, multiple):
        self.multiple = multiple
        self.direction = 0
        self.points = []
        self.hi = self.lo = None

    def update(self, r):
        if not isfinite(r.atr):
            return None
        if self.hi is None:
            self.hi = self.lo = r
            return None
        if self.direction == 0:
            if r.h > self.hi.h:
                self.hi = r
            if r.l < self.lo.l:
                self.lo = r
            if self.hi.Index == self.lo.Index or self.hi.h - self.lo.l < self.multiple * r.atr:
                return None
            kind = 1 if self.hi.Index < self.lo.Index else -1
        elif self.direction == 1:
            if r.h > self.hi.h:
                self.hi = r
                return None
            if self.hi.h - r.l < self.multiple * r.atr:
                return None
            kind = 1
        else:
            if r.l < self.lo.l:
                self.lo = r
                return None
            if r.h - self.lo.l < self.multiple * r.atr:
                return None
            kind = -1
        p = self.hi if kind == 1 else self.lo
        price = p.h if kind == 1 else p.l
        importance = 0.0
        if self.points:
            left = self.points[-1]
            # Vertical PIP distance on the completed reversal segment only.
            line = left.price + (r.c - left.price) * (p.Index - left.i) / (r.Index - left.i)
            importance = abs(price - line) / r.atr
        result = Pivot(p.Index, p.close_time, r.close_time, price, kind, p.rsi, importance)
        if self.direction:
            self.lo = self.hi = r
        self.direction = -kind
        self.points.append(result)
        return result


def pip(points, count):
    """Recursive maximum vertical error on confirmed pivots ending at this close."""
    if len(points) <= count:
        return points
    keep = [0, len(points) - 1]
    while len(keep) < count:
        errors = []
        for a, b in pairwise(keep):
            left, right = points[a], points[b]
            slope = (right.price - left.price) / (right.i - left.i)
            for j in range(a + 1, b):
                p = points[j]
                errors.append((abs(p.price - left.price - slope * (p.i - left.i)), j))
        keep.append(max(errors)[1])
        keep.sort()
    return [points[i] for i in keep]


def impulse(points, degree):
    """Direction-normalized impulse through wave 3, 4 or 5. No truncated fifths."""
    n = len(points) - 1
    if n not in (3, 4, 5):
        return None
    sign = -points[0].kind
    q = np.array([p.price * sign for p in points])
    if any(delta * (-1) ** j <= 0 for j, delta in enumerate(np.diff(q))):
        return None
    if q[2] <= q[0] or q[3] <= q[1]:
        return None
    one, three = q[1] - q[0], q[3] - q[2]
    if n == 5 and (q[5] <= q[3] or three < min(one, q[5] - q[4])):
        return None
    if n >= 4 and q[4] <= q[1]:
        return {"diagonal": True, "points": points} if q[4] > q[2] else None

    def fit(x, lo, hi):
        return exp(-4 * max(lo - x, x - hi, 0))

    scores = [fit((q[1] - q[2]) / one, 0.5, 0.618), fit(three / one, 1.618, 2.618)]
    m = [p.momentum * sign for p in points]
    scores.append(float(m[3] > m[1]))
    if n >= 4:
        scores.append(fit((q[3] - q[4]) / three, 0.382, 0.382))
    if n == 5:
        five = q[5] - q[4]
        scores.extend(
            [max(fit(five / one, 0.618, 1.0), fit(five / (q[3] - q[0]), 0.618, 0.618)), float(m[3] > m[5])]
        )
        targets = [q[5] - k * (q[5] - q[0]) for k in (0.236, 0.382)]
    elif n == 4:
        targets = [q[4] + 0.618 * one, q[4] + one, q[4] + 0.618 * (q[3] - q[0])]
        targets = [v for v in targets if v > q[3] and (three >= one or v - q[4] <= three)]
    else:
        targets = [q[3] - k * three for k in (0.236, 0.382, 0.5) if q[3] - k * three > q[1]]
    if not targets:
        return None
    zone = sorted(sign * v for v in targets)
    return dict(
        diagonal=False,
        points=points,
        degree=degree,
        stage=n,
        direction=sign,
        invalidation=points[-1 if n == 5 else 1].price,
        breach=sign if n == 5 else -sign,
        zone=(zone[0], zone[-1]),
        next_wave="A" if n == 5 else str(n + 1),
        score=sum(scores) / len(scores),
    )


def rank(active, k=3):
    """Relative softmax weights include a fixed no-count hypothesis."""
    mass = sum(exp(4 * (a["score"] - 0.5)) for a in active) + 1
    return [
        dict(a, confidence=exp(4 * (a["score"] - 0.5)) / mass)
        for a in sorted(active, key=lambda a: -a["score"])[:k]
    ]


def boundary(a, b, i):
    return a.price + (b.price - a.price) * (i - a.i) / (b.i - a.i)


def breakout(z, r, previous):
    """Require a fresh close crossing and participation. Route reversals separately."""
    if not r.expansion or len(z) < 3 or r.Index - z[-1].i > 24 or r.regime not in ("trend", "range"):
        return "", 0, 0.0
    atr = r.atr

    def crossed(side, a, b=None):
        now = boundary(a, b, r.Index) if b else a.price
        before = boundary(a, b, r.Index - 1) if b else a.price
        if side * (previous - before) <= 0 and side * (r.c - now) > 0:
            return (r.c - now) / atr
        return 0.0

    a, b, c = z[-3:]
    side = -c.kind
    if r.regime == "range" or r.trend == side:
        if len(z) >= 5:
            u, v = z[-5:-3]
            d = crossed(side, v, b)
            if (
                d
                and abs(u.price - c.price) < atr
                and -side * (a.price - u.price) > 0.5 * atr
                and -side * (a.price - c.price) > 0.5 * atr
            ):
                return ("head_shoulders" if side < 0 else "inverse_head_shoulders"), side, d
        d = crossed(side, b)
        if d and abs(a.price - c.price) < 0.7 * atr and abs(a.price - b.price) > 1.5 * atr:
            return ("double_top" if side < 0 else "double_bottom"), side, d
    if len(z) < 5 or r.regime != "trend":
        return "", 0, 0.0
    pole, *tail = z[-5:]
    h1, h2 = [p for p in tail if p.kind == 1]
    l1, l2 = [p for p in tail if p.kind == -1]
    top = (h2.price - h1.price) / (h2.i - h1.i)
    low = (l2.price - l1.price) / (l2.i - l1.i)
    side = int(r.trend)
    d = crossed(side, h1, h2) if side > 0 else crossed(side, l1, l2)
    if d and boundary(h1, h2, r.Index) > boundary(l1, l2, r.Index):
        if top < low and top <= 0 <= low:
            return "triangle", side, d
        if (
            side * (tail[0].price - pole.price) > 3 * atr
            and side * (top + low) < 0
            and abs(top - low) < 0.08 * atr
        ):
            return "flag", side, d
        if top < low and top * low > 0 and side * top < 0:
            return "wedge", side, d
    return "", 0, 0.0


def detect(x, k=3):
    engines = [Reversals(scale) for scale in (1.8, 3.5, 6.0)]
    active, rows, previous = {}, [], None
    importance = 0.0
    for r in x.itertuples():
        confirmed, diagonals = [], []
        for degree, engine in enumerate(engines, 1):
            p = engine.update(r)
            if p is None:
                continue
            confirmed.append((degree, p))
            active[degree] = []
            recent = engine.points[-12:]
            for size in (4, 5, 6):
                if len(recent) < size:
                    continue
                a = impulse(recent[-size:], degree)
                if a and a["diagonal"]:
                    diagonals.append(a)
                elif a:
                    # Check the path between the extremum and its delayed confirmation too.
                    tail = x.iloc[p.i + 1 : r.Index + 1]
                    edge = tail.h.max() if a["breach"] > 0 else tail.l.min()
                    if a["breach"] * (edge - a["invalidation"]) < 0:
                        active[degree].append(a)
        for degree, counts in active.items():
            active[degree] = [
                a
                for a in counts
                if r.Index - a["points"][-1].i <= 96
                and a["breach"] * ((r.h if a["breach"] > 0 else r.l) - a["invalidation"]) < 0
            ]
        counts = rank([a for group in active.values() for a in group], k) if r.regime == "trend" else []
        best = counts[0] if counts else {}
        z = engines[0].points
        name, side, distance = breakout(z, r, previous)
        swing = (z[-1].price - z[-2].price) / r.atr if len(z) >= 2 else 0.0
        major = pip(z[-12:], 5) if confirmed and z else []
        if major:
            importance = sum(p.importance for p in major) / len(major)
        rows.append(
            dict(
                pivots=confirmed,
                counts=counts,
                diagonals=diagonals,
                pattern=name,
                pattern_dir=side,
                distance=distance,
                swing=swing,
                pip=importance if z else 0.0,
                wave_dir=best.get("direction", 0),
                confidence=best.get("confidence", 0.0),
                degree=best.get("degree", 0),
                stage=best.get("stage", 0),
            )
        )
        previous = r.c
    return pd.DataFrame(rows)
