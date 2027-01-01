"""Only stage A. No outcome evaluation."""

from pathlib import Path
import numpy as np, pandas as pd, math, hashlib, json, zipfile
from collections import deque

SHUFFLES = 20000
STOP = pd.Timestamp("2026-12-31", tz="UTC").value // 60000000000


def adjust(p):
    p = np.asarray(p, float)
    assert np.isfinite(p).all() and ((p >= 0) & (p <= 1)).all()
    order = np.argsort(p)
    out = np.empty_like(p)
    out[order] = np.minimum(
        1, np.maximum.accumulate(p[order] * np.arange(len(p), 0, -1))
    )
    return out


def reserve(previous, rows, path):
    assert len(previous) >= 843 and previous.trial.tolist() == list(
        range(1, len(previous) + 1)
    )
    assert len(rows) > 0 and "p" not in rows and "trial" not in rows
    rows = rows.assign(
        trial=np.arange(len(previous) + 1, len(previous) + len(rows) + 1),
        p=1.0,
        status="registered",
        shuffles=SHUFFLES,
    )
    ledger = pd.concat([previous, rows], ignore_index=True)
    ledger["holm"] = adjust(ledger.p)
    ledger.to_csv(path, index=False, mode="x")
    return ledger


def finish(ledger, trial, observed, null):
    assert (
        SHUFFLES == 20000
        and np.shape(null) == (SHUFFLES,)
        and np.isfinite(null).all()
        and np.isfinite(observed)
    )
    row = ledger.trial.eq(trial)
    assert (
        row.sum() == 1
        and trial > 843
        and ledger.loc[row, "status"].item() == "registered"
    )
    ledger.loc[row, "p"] = (1 + np.count_nonzero(np.asarray(null) >= observed)) / (
        SHUFFLES + 1
    )
    ledger.loc[row, "status"] = "tested"
    ledger["holm"] = adjust(ledger.p)
    return ledger


def scaled(share, rate, premium):
    return np.clip(
        np.array([3 * (2 * share - 1), 5000 * rate, 2000 * premium]), -3, 3
    ).astype("float32")


def predicates(x6, x9, x11):
    return x6 < np.float32(-0.6), abs(x9) >= np.float32(1), abs(x11) >= np.float32(0.4)


def test_thresholds():
    for n in range(10001):
        for sign in (-1, 1):
            x = scaled(n / 10000, sign * n / 1000000, sign * n / 1000000)
            assert predicates(*x) == (n < 4000, n >= 200, n >= 200)
    assert predicates(*scaled(0.4, 0.0002, -0.0002)) == (False, True, True)
    np.testing.assert_allclose(adjust([0.04, 0.01, 0.5]), [0.08, 0.03, 0.5])
    assert SHUFFLES == 20000


def minute(x):
    return (
        pd.to_datetime(x, utc=True, errors="coerce").dt.as_unit("ns").astype("int64")
        // 60000000000
    )


def releases():
    a = pd.read_csv("metrics.csv")
    assert len(a) == 4911 and not a.duplicated(["symbol", "date"]).any()
    conflict = set(pd.read_csv("conflicts.csv").file)
    a["end"] = minute(a.date) + 1440
    a["known"] = np.maximum(
        a.end,
        np.minimum(
            minute(a.modified),
            minute(a.previous_modified).where(a.previous_modified.notna(), 10**12),
        )
        + 1,
    )
    assert (a.end <= STOP).all() and (a.known >= a.end).all()
    a["delay_min"] = a.known - a.end
    valid = (
        (a.unique >= 2)
        & (a.oi_first > 0)
        & (a.oi_last > 0)
        & np.isfinite(a.oi_first)
        & np.isfinite(a.oi_last)
        & ~a.key.str.split("/").str[-1].isin(conflict)
    )
    a["valid"] = valid
    a["usable"] = valid & (a.delay_min <= 4320) & (a.known < STOP)
    a["log_change"] = np.log(a.oi_last.where(valid) / a.oi_first.where(valid))
    a["month"] = a.date.str[:7]
    a[
        [
            "symbol",
            "date",
            "end",
            "known",
            "delay_min",
            "valid",
            "usable",
            "log_change",
            "oi_last",
        ]
    ].to_csv("daily.csv", index=False)
    return a


def available(a):
    x = a[a.usable].sort_values(["known", "end"])
    return x.loc[x.end == x.end.cummax()].drop_duplicates("known", keep="last")


def asof(x, t):
    if not len(x):
        return np.full(len(t), np.nan)
    j = np.searchsorted(x.known.to_numpy(), t, side="right") - 1
    ends = x.end.to_numpy()[j]
    return np.where((j >= 0) & (t - ends <= 4320), x.log_change.to_numpy()[j], np.nan)


def coverage(a):
    grid = pd.read_csv("grid.csv")
    assert len(grid) == 129529 and (grid.call_utc_min + 120 <= STOP).all()
    report = []
    panels = []
    for s, d in grid.groupby("market"):
        raw = a[a.symbol == s]
        x = available(raw)
        d = d.copy()
        d["log_change"] = asof(x, d.call_utc_min.to_numpy())
        d["available"] = d.log_change.notna()
        d["different"] = d.available.ne(d.x15.astype(bool))
        panels.append(d)
        for m in pd.period_range("2020-01", "2026-12", freq="M").astype(str):
            u = raw[raw.month == m]
            v = d[d.month == m]
            report.append(
                [
                    s,
                    m,
                    len(u),
                    int(u.valid.sum()),
                    int(u.usable.sum()),
                    u.loc[u.usable, "delay_min"].median() if u.usable.any() else None,
                    len(v),
                    int(v.x15.sum()),
                    int(v.available.sum()),
                    int(v.different.sum()),
                    v.available.mean() * 100,
                ]
            )
    out = pd.DataFrame(
        report,
        columns="market month files valid releases median_delay_minutes opportunities old_known rebuilt_known changed coverage_pct".split(),
    )
    out.to_csv("monthly.csv", index=False)
    pd.concat(panels).to_csv("hourly.csv", index=False)
    year = out.groupby(["market", out.month.str[:4].rename("year")])[
        ["opportunities", "old_known", "rebuilt_known", "changed"]
    ].sum()
    year["pct"] = 100 * year.rebuilt_known / year.opportunities
    year.to_csv("annual.csv")
    print(year.loc[["BTCUSDT", "ETHUSDT"]].round(2).to_string())


def batch(b, x):
    c = b.c
    tr = pd.concat(
        [b.high - b.low, (b.high - c.shift()).abs(), (b.low - c.shift()).abs()], axis=1
    ).max(axis=1)
    atr = tr.copy()
    atr[:13] = np.nan
    atr.iloc[13] = tr[:14].mean()
    atr = atr.ewm(alpha=1 / 14, adjust=False, min_periods=1).mean()
    r = np.log(c / b.o)
    sd = r.shift().rolling(24).std()
    share = b.buy / b.volume
    intensity = np.log((1 + b["count"]) / (1 + b["count"].rolling(12).sum() / 12))
    oi = asof(x, b.cut.to_numpy())
    sell = (3 * (2 * share - 1)).astype("float32") < np.float32(-0.6)
    unwind = sell & (r < -2 * sd) & (sd > 0) & (intensity > np.log(1.5)) & (oi < 0)
    crowd = np.where(
        (b.x10 == 1)
        & (b.x12 == 1)
        & (b.x9 * b.x11 > 0)
        & (b.x9.abs() >= 1)
        & (b.x11.abs() >= 0.4),
        -np.sign(b.x9),
        0,
    )
    events = []
    start = 13
    seek_high = True
    for i in range(13, len(b)):
        prices = (b.high if seek_high else b.low).iloc[start : i + 1]
        j = prices.idxmax() if seek_high else prices.idxmin()
        direction = 1 if seek_high else -1
        if direction * (prices[j] - c[i]) >= 2 * atr[i]:
            events.append((i, j, direction, prices[j]))
            start = i + 1
            seek_high = not seek_high
    return (
        np.column_stack([atr, r, sd, share, intensity, oi]),
        events,
        np.column_stack([unwind, crowd]),
    )


def stream(b, x):
    releases = iter(x.itertuples())
    nxt = next(releases, None)
    latest = None
    returns = deque(maxlen=24)
    counts = deque(maxlen=12)
    features = []
    events = []
    signals = []
    prev = None
    atr = np.nan
    total = 0
    direction = 1
    extreme = None
    for i, v in enumerate(b.itertuples()):
        while nxt is not None and nxt.known <= v.cut:
            latest = nxt
            nxt = next(releases, None)
        oi = (
            latest.log_change
            if latest is not None and v.cut - latest.end <= 4320
            else np.nan
        )
        tr = (
            v.high - v.low
            if prev is None
            else max(v.high - v.low, abs(v.high - prev), abs(v.low - prev))
        )
        prev = v.c
        if i < 14:
            total += tr
            if i == 13:
                atr = total / 14
        else:
            atr = (13 * atr + tr) / 14
        if i >= 13:
            p = v.high if direction == 1 else v.low
            if extreme is None or direction * (p - extreme) > 0:
                extreme = p
                j = i
            if direction * (extreme - v.c) >= 2 * atr:
                events.append((i, j, direction, extreme))
                direction *= -1
                extreme = None
        sd = np.std(returns, ddof=1) if len(returns) == 24 else np.nan
        r = math.log(v.c / v.o)
        returns.append(r)
        counts.append(v.count)
        intensity = (
            math.log((1 + v.count) / (1 + sum(counts) / 12))
            if len(counts) == 12
            else np.nan
        )
        share = v.buy / v.volume
        flags = predicates(
            np.float32(3 * (2 * share - 1)), np.float32(v.x9), np.float32(v.x11)
        )
        features.append([atr, r, sd, share, intensity, oi])
        signals.append(
            [
                int(
                    flags[0]
                    and sd > 0
                    and r < -2 * sd
                    and intensity > math.log(1.5)
                    and oi < 0
                ),
                -np.sign(v.x9)
                if v.x10 == v.x12 == 1 and v.x9 * v.x11 > 0 and flags[1] and flags[2]
                else 0,
            ]
        )
    return np.array(features), events, np.array(signals)


def leak(a):
    bars = pd.read_csv("bars.csv")
    rows = []
    for s, b in bars.groupby("symbol"):
        b = b.reset_index(drop=True)
        b["cut"] = b.t // 60000 + 60
        assert b.cut.diff().dropna().eq(60).all() and b.cut.max() < STOP
        x = available(a[a.symbol == s])
        f, e, y = batch(b, x)
        u, v, w = stream(b, x)
        np.testing.assert_allclose(f, u, rtol=1e-10, atol=1e-12, equal_nan=True)
        assert e == v and len(e) > 0 and all(i >= j for i, j, _, _ in e)
        np.testing.assert_array_equal(y, w)
        for n in [14, 25, 300, len(b) // 2, len(b) - 1]:
            fp, ep, yp = batch(b.iloc[:n], x[x.known <= b.cut.iloc[n - 1]])
            np.testing.assert_allclose(fp, f[:n], equal_nan=True)
            assert ep == [event for event in e if event[0] < n]
            np.testing.assert_array_equal(yp, y[:n])
        rows.append(
            [s, len(b), len(e), int(y[:, 0].sum()), int(np.count_nonzero(y[:, 1]))]
        )
    out = pd.DataFrame(
        rows,
        columns=["market", "bars", "confirmations", "unwind_flags", "crowding_flags"],
    )
    out.to_csv("parity.csv", index=False)
    print(out.to_string(index=False))


def audit():
    test_thresholds()
    a = releases()
    coverage(a)
    leak(a)
    print("PASS - Stage A data and parity checks. No performance trials.")
