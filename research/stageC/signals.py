"""Signal-only module. No entry, exit, return or control fields."""

from collections import deque
from engine import Structure, HOLDS, POOL, MARKETS
import numpy as np, pandas as pd

NAMES = ["wave3", "wave5", "sweep", "retest", "pullback", "unwind"]
FIELDS = "end o h l c n r sd share intensity oi".split()


class Detector:
    def __init__(self, w):
        self.structure = Structure(w)
        self.reset()

    def reset(self):
        self.turns = deque(maxlen=6)
        self.window = deque(maxlen=20)
        self.levels = {1: [], -1: []}
        self.used = {}
        self.pull = {}
        self.index = 0

    def step(self, b):
        seg = self.structure.segment
        st = self.structure.push(b.end, b.o, b.h, b.l, b.c, b.n)
        if st.segment != seg:
            self.reset()
        i = self.index
        self.index += 1
        a = st.atr
        found = [[] for _ in NAMES]

        def emit(k, d, level):
            found[k].append((d, level, b.c - d * a))

        if st.event:
            self.turns.append(st.event)
            self.pull[st.event.side] = None
        if a and a > 0:
            for d in (1, -1):
                high = b.h if d > 0 else -b.l
                low = b.l if d > 0 else -b.h
                c = d * b.c
                seq = [p.price * d for p in self.turns]
                last = self.turns[-1] if self.turns else None
                if len(seq) >= 3 and last.side == -d:
                    x, y, z = seq[-3:]
                    if (
                        y > x
                        and 0.382 <= (y - z) / (y - x) <= 0.786
                        and c > y
                        and self.used.get(("wave", d)) != last.confirmed
                    ):
                        emit(0, d, y * d)
                        self.used["wave", d] = last.confirmed
                if len(seq) == 6 and st.event and st.event.side == d:
                    x, y, z, u, v, w = seq
                    if x < z < y < v < u < w and u - z >= min(y - x, w - v):
                        emit(1, -d, (w - 2 * a) * d)
                if len(self.window) == 20:
                    floor = min(p.l if d > 0 else -p.h for p in self.window)
                    ceil = max(p.h if d > 0 else -p.l for p in self.window)
                    if low < floor < c:
                        emit(2, d, floor * d)
                    keep = []
                    match = None
                    for stamp, level in self.levels[d]:
                        if i - stamp > 5:
                            continue
                        if abs(low - level) <= 0.25 * a and c > level:
                            match = level
                        else:
                            keep.append((stamp, level))
                    if match is not None:
                        emit(3, d, match * d)
                    if c > ceil:
                        keep.append((i, ceil))
                    self.levels[d] = keep
                highs = [p for p in self.turns if p.side == d]
                lows = [p for p in self.turns if p.side == -d]
                if highs:
                    val = self.pull.get(d)
                    self.pull[d] = low if val is None else min(low, val)
                if len(highs) >= 2 and len(lows) >= 2 and self.window:
                    prev = self.window[-1]
                    threshold = prev.h if d > 0 else -prev.l
                    if (
                        d * (highs[-1].price - highs[-2].price) > 0
                        and d * (lows[-1].price - lows[-2].price) > 0
                        and highs[-1].price * d - self.pull[d] >= a
                        and c > threshold
                        and self.used.get(("pull", d)) != highs[-1].confirmed
                    ):
                        emit(4, d, threshold * d)
                        self.used["pull", d] = highs[-1].confirmed
            if (
                b.sd > 0
                and b.r < -2 * b.sd
                and b.share < 0.4
                and b.intensity > 1.5
                and b.oi < 0
            ):
                emit(5, 1, b.c)
            self.window.append(b)
        # Need the entire trailing window, including the first 13 warmup bars.
        elif b.n == self.structure.width:
            self.window.append(b)
        return st, [x[0] if len(x) == 1 else (0, np.nan, np.nan) for x in found]


def scan(frame, w):
    det = Detector(w)
    return [det.step(b) for b in frame[FIELDS].itertuples(index=False)]


def signals(frame, w):
    records = scan(frame, w)
    for j in [14, len(frame) // 3, len(frame) // 2, len(frame) - 1]:
        assert scan(frame.iloc[:j], w) == records[:j]
    np.testing.assert_allclose(
        [r.atr if r.atr is not None else np.nan for r, _ in records],
        frame.atr,
        equal_nan=True,
    )
    assert [r.segment for r, _ in records] == frame.segment.tolist()
    return np.array([v for _, v in records])
