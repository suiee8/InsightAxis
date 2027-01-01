"""Phase 3 design adapted to per-row cutoffs."""

import numpy as np
import pandas as pd

BITS = (np.arange(32)[:, None] >> np.arange(5)) & 1
FOMC = [
    "0129 0318 0429 0610 0729 0916 1105 1216",
    "0127 0317 0428 0616 0728 0922 1103 1215",
    "0126 0316 0504 0615 0727 0921 1102 1214",
    "0201 0322 0503 0614 0726 0920 1101 1213",
    "0131 0320 0501 0612 0731 0918 1107 1218",
    "0129 0319 0507 0618 0730 0917 1029 1210",
    "0128 0318 0429 0617 0729 0916 1028 1209",
]
events = np.array(
    [
        int(pd.Timestamp(str(y) + d + " 14:00", tz="America/New_York").timestamp() / 60)
        for y, md in enumerate(FOMC, 2020)
        for d in md.split()
    ]
)
names = ["returns", "flow", "funding", "position", "btc_lead", "calendar", "macro"]
columns = [6, 3, 4, 3, 3, 8, 4]
group_id = np.repeat(np.arange(7), columns)


def prior(frame, cut, days, keys):
    out = np.zeros((len(cut), len(keys) + 1))
    if frame.empty:
        return out
    a = frame.sort_values("known")
    if "observed" in a:
        a = a[a.observed >= a.observed.cummax()]
        assert (a.known >= a.observed).all()
    known = a.known.to_numpy(int)
    j = np.searchsorted(known, cut, side="right") - 1
    valid = (j >= 0) & (
        cut - a.get("observed", a.known).to_numpy(int)[j] <= 1440 * days
    )
    assert (known[j[valid]] <= cut[valid]).all()
    out[valid, :-1] = a[keys].to_numpy(float)[j[valid]]
    out[valid, -1] = 1
    return out


def design(s, z, g, metrics, macro):
    t = z.t.to_numpy()
    cut = t - z.lead.to_numpy()
    idx = cut - g.index[0]
    assert min(idx) >= 720 and max(idx) <= len(g)

    def agg(key, w):
        return g[key].rolling(w, min_periods=w).sum().to_numpy()[idx - 1]

    def zero(v):
        return np.where(np.isfinite(v), v, 0)

    bias = np.ones(len(t))
    flow = 2 * agg("buy", 60) / agg("volume", 60) - 1
    intensity = np.log((1 + agg("trades", 60)) / (1 + agg("trades", 720) / 12))
    # Lag premium a further hour. Only actual nonzero funding settlements
    # are used, never a retrospectively imputed zero or interval estimate.
    premium = g.premium.rolling(60).mean().shift(60).to_numpy()[idx - 1] * 2000
    v = g.funding
    rate = v.where(v.ne(0)).shift(60).ffill(limit=720).to_numpy()[idx - 1] * 5000
    pos = prior(metrics, cut, 3, ["oi", "ratio"])
    pos[:, 0] *= 10
    btc = np.zeros((len(t), 3))
    if s == "ETHUSDT":
        for j, w in enumerate([60, 240]):
            btc[:, j] = 100 * (
                g.bclose.to_numpy()[idx - 1] / g.bopen.to_numpy()[idx - w] - 1
            )
        btc[:, 2] = np.isfinite(btc[:, :2]).all(1)
        btc[btc[:, 2] == 0] = 0
    hour = t % 1440 / 60
    angle = 2 * np.pi * hour / 24
    dow = (t // 1440 + 3) % 7
    day = 2 * np.pi * dow / 7
    meet = np.searchsorted(events, t + z.h.to_numpy()) > np.searchsorted(events, t)
    cal = np.column_stack(
        [
            np.sin(angle),
            np.cos(angle),
            np.sin(day),
            np.cos(day),
            dow >= 5,
            (hour >= 7) & (hour < 16),
            (hour >= 13) & (hour < 22),
            meet,
        ]
    )
    mac = np.zeros((len(t), 4))
    if s.startswith("XA"):
        for j, a in enumerate(macro):
            mac[:, 2 * j : 2 * j + 2] = prior(a, cut, [14, 50][j], ["change"])
    x = np.column_stack(
        [
            bias,
            2 * BITS[z.code.to_numpy()] - 1,
            3 * zero(flow),
            zero(intensity),
            np.isfinite(flow) & np.isfinite(intensity),
            zero(rate),
            np.isfinite(rate),
            zero(premium),
            np.isfinite(premium),
            pos,
            btc,
            cal,
            mac,
        ]
    )
    assert x.shape == (len(z), len(group_id)) and np.isfinite(x).all()
    return np.clip(x, -3, 3).astype("float32")
