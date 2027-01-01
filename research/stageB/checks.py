import pandas as pd, numpy as np, math
from engine import *

STOP = 29977920


def aggregate(z, width):
    assert z.end.diff().dropna().eq(240).all() and z.end.max() <= STOP
    if width == 240:
        return z.reset_index(drop=True)
    if width != 1440:
        raise ValueError("unsupported width")
    q = z.groupby((z.end - 1) // 1440 * 1440 + 1440).agg(
        o=("o", "first"),
        h=("h", "max"),
        l=("l", "min"),
        c=("c", "last"),
        n=("n", "sum"),
    )
    q.loc[q.n != 1440, ["o", "h", "l", "c"]] = np.nan
    return q.reset_index()


def reference(z, width):
    # Independent array calculation. Recompute extrema from each leg's start.
    times = z.end.to_numpy()
    ok = z.n.eq(width).to_numpy()
    segment = np.cumsum(~ok)
    high = z.h.to_numpy()
    low = z.l.to_numpy()
    close = z.c.to_numpy()
    result = [
        Snapshot(int(t), None, None, None, int(s)) for t, s in zip(times, segment)
    ]
    boundaries = np.flatnonzero(np.diff(np.r_[False, ok, False]))
    for begin, end in boundaries.reshape(-1, 2):
        if end - begin < 14:
            continue
        h = high[begin:end]
        l = low[begin:end]
        c = close[begin:end]
        prev = np.r_[c[0], c[:-1]]
        tr = np.maximum(h, prev) - np.minimum(l, prev)
        atr = (
            pd.Series(np.r_[tr[:14].mean(), tr[14:]])
            .ewm(alpha=1 / 14, adjust=False)
            .mean()
            .to_numpy()
        )
        start = begin + 13
        side = 1
        for i, v in enumerate(atr, start):
            price = high if side > 0 else low
            j = start + np.argmax(side * price[start : i + 1])
            candidate = (side, int(times[j]), float(price[j]))
            event = None
            if v > 0 and side * (price[j] - close[i]) >= 2 * v:
                event = Point(side, int(times[j]), int(times[i]), float(price[j]))
                start = i + 1
                side = -side
                candidate = None
            result[i] = Snapshot(int(times[i]), v, candidate, event, int(segment[i]))
    return result


def compare(a, b):
    assert len(a) == len(b)
    for x, y in zip(a, b):
        assert (x.end, x.leg, x.event, x.segment) == (y.end, y.leg, y.event, y.segment)
        assert (x.atr is None and y.atr is None) or math.isclose(
            x.atr, y.atr, rel_tol=1e-10, abs_tol=1e-10
        )


def fail(fn):
    try:
        fn()
    except ValueError:
        return
    raise AssertionError("expected rejection")


def contracts():
    assert dict(HOLDS) == {240: 1440, 1440: 7200} and NOTICE == 60
    fail(lambda: Structure(60))
    for width, limit in HOLDS.items():
        b = Book()
        t = 14400
        slot = b.request(POOL[0], "test", width, t)
        assert slot.entry == t + 60 and slot.deadline == t + 60 + limit
        assert b.request(POOL[0], "test", 1440, t) is None
        assert b.request(POOL[1], "test", width, t) and b.request(
            POOL[0], "other", width, t
        )
        fail(lambda: b.close(slot, t + 59))
        assert b.request(POOL[0], "test", width, t + width) is None
        b.close(slot, t + width + 1)
        assert b.request(POOL[0], "test", width, t + 2 * width)
        fail(lambda: b.close(slot, t + 2 * width))
        fail(lambda: b.advance(t))
        b = Book()
        slot = b.request(POOL[0], "test", width, t)
        assert b.request(POOL[0], "test", width, t + limit) is None
        b.advance(slot.deadline)
        assert not b.slots
        assert b.request(POOL[0], "test", width, t + limit + width)
    assert not calendar_ready(26297280, 26297280 + 730 * 1440)
    assert calendar_ready(26297280, 26297280 + 731 * 1440)
    fail(lambda: decision_rows(pd.DataFrame({"market": [POOL[0], *METALS]})))


def audit():
    contracts()
    df = pd.read_csv("bars.csv", float_precision="round_trip")
    summary = []
    points = []
    states = []
    for market in MARKETS:
        z = df[df.market == market]
        for width, limit in HOLDS.items():
            d = aggregate(z, width)
            b = Structure(width)
            stream = [
                b.push(*v)
                for v in d[["end", "o", "h", "l", "c", "n"]].itertuples(
                    index=False, name=None
                )
            ]
            compare(stream, reference(d, width))
            for k in [13, 14, len(d) // 3, len(d) // 2, len(d) - 1]:
                compare(stream[:k], reference(d.iloc[:k], width))
            first = int(d.end[d.n.eq(width)].iloc[0]) - width
            for snap in stream:
                if snap.event:
                    p = snap.event
                    assert p.extreme_end <= p.confirmed == snap.end
                    points.append(
                        [
                            market,
                            width,
                            snap.segment,
                            p.side,
                            p.extreme_end,
                            p.confirmed,
                            p.price,
                        ]
                    )
                states.append(
                    [
                        market,
                        width,
                        snap.end,
                        snap.segment,
                        snap.atr,
                        *(snap.leg or (None, None, None)),
                        bool(snap.event),
                    ]
                )
            summary.append(
                [
                    market,
                    width,
                    limit,
                    len(d),
                    int(d.n.ne(width).sum()),
                    sum(s.atr is not None for s in stream),
                    sum(s.event is not None for s in stream),
                    first,
                    calendar_ready(first, STOP),
                    market in POOL,
                ]
            )
    a = pd.DataFrame(
        summary,
        columns="market minutes max_hold bars incomplete ready confirmations first_open two_years decision_pool".split(),
    )
    assert len(decision_rows(a)) == 4 and not a[a.market.isin(METALS)].two_years.any()
    a.to_csv("coverage.csv", index=False)
    pd.DataFrame(
        points,
        columns="market minutes segment side extreme_end confirmed price".split(),
    ).to_csv("confirmed.csv", index=False)
    pd.DataFrame(
        states,
        columns="market minutes end segment atr provisional_side provisional_end provisional_price confirmed_now".split(),
    ).to_csv("states.csv", index=False)
    print(a.to_string(index=False))
    print(
        "PASS Stage B - eight streaming and batch comparisons, 40 prefixes, timing, pool and overlap checks. No trading trials."
    )
