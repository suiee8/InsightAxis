"""Offline gold and silver feature selection. Never loads or publishes live signals."""

import json
from datetime import date
from urllib.parse import quote
from urllib.request import Request, urlopen

import numpy as np
from dukascopy_history import CACHE, METALS, STEP, check_manifest, digest, months, read
from matched_history import inputs, reconcile
from metals_transfer import (
    DAY,
    START,
    UNTIL,
    WEEK,
    bootstrap,
    fit,
    metrics,
    predict,
    windows,
)
from phase28_data import MS, candles
from quant_archive import epoch

OUT = CACHE / "features"
END = date(2026, 12, 17)
ERAS = ((date(2016, 1, 1), date(2025, 3, 1)), (START, END))
MACRO = {"dollar": "DX-Y.NYB", "yield": "^TNX"}


def packet(url, log):
    OUT.mkdir(exist_ok=True, parents=True)
    path = OUT / (digest(url.encode()) + ".json")
    if path.exists():
        saved = json.loads(path.read_bytes())
        raw = saved["raw"].encode()
        if saved["url"] != url or digest(raw) != saved["sha256"]:
            raise ValueError("Changed input")
    else:
        with urlopen(
            Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=25
        ) as response:
            raw = response.read(2000001)
            if response.geturl() != url or len(raw) > 2000000:
                raise ValueError("Unexpected response")
        json.loads(raw)
        path.write_text(
            json.dumps({"raw": raw.decode(), "url": url, "sha256": digest(raw)})
        )
    log[url] = digest(raw)
    return json.loads(raw)


def macro(era, log):
    lo, hi = map(epoch, ERAS[era])
    data = {}
    for name, symbol in MACRO.items():
        url = (
            f"https://query1.finance.yahoo.com/v8/finance/chart/{quote(symbol)}"
            f"?interval=1d&period1={lo // 1000}&period2={hi // 1000}"
        )
        series = packet(url, log)["chart"]["result"][0]
        if series["meta"]["symbol"] != symbol:
            raise ValueError("Wrong macro series")
        pairs = [
            (t * 1000, v)
            for t, v in zip(
                series["timestamp"],
                series["indicators"]["quote"][0]["close"],
                strict=True,
            )
            if v is not None
        ]
        ts, close = map(np.array, zip(*pairs, strict=True))
        days = ts // MS
        if (
            ts.min() < lo
            or ts.max() >= hi
            or np.any(np.diff(days) <= 0)
            or not np.isfinite(close).all()
            or close.min() <= 0
            or len(days) < (hi - lo) / MS * 0.5
        ):
            raise ValueError("Unexpected daily data")
        change = 100 * np.diff(np.log(close)) if name == "dollar" else np.diff(close)
        data[name] = (days[1:] + 2, change)
    return data


def asof(ts, available, values):
    day = ts // MS
    i = np.searchsorted(available, day, side="right") - 1
    return np.where((i >= 0) & (day - available[i] <= 3), values[i], 0.0)


def binance(s, log):
    closes, _, hashes = inputs(s + "T", UNTIL)
    log[s] = hashes
    lo, hi = epoch(UNTIL), epoch(END)

    def bars(tf, a, b):
        url = (
            f"https://fapi.binance.com/fapi/v1/klines?symbol={s}T&interval={tf}"
            f"&startTime={a}&endTime={b - 1}&limit=1000"
        )
        return [tuple(row) for row in candles(packet(url, log), a, b, tf)]

    mid = lo + MS // 2
    native = bars("15m", lo, hi)
    log[s + "-open-differences"] = reconcile(
        bars("1m", lo, mid) + bars("1m", mid, hi), native, lo, hi
    )
    return np.arange(epoch(START), hi, STEP), np.array(closes + [r[4] for r in native])


def features(series, peer, daily):
    ts, rows = windows(*series)
    prior = rows[:, :5]
    last = prior[:, -1]
    hour = ts % MS // 3600000
    weekend = (ts // MS + 3) % 7 >= 5
    session = np.select(
        [weekend, hour < 7, hour < 13, hour < 17, hour < 22], [0, 1, 2, 3, 4], default=5
    )
    # Contrast the last completed bar's magnitude with the prior four.
    high = abs(last) > np.sqrt(np.mean(prior[:, :4] ** 2, axis=1))
    # Require only prior peer bars. Do not condition on its target bar existing.
    t, p = peer
    i = np.searchsorted(t, ts) - 1
    valid = (i >= 5) & (t[i] == ts - STEP) & (t[i - 5] == ts - 6 * STEP)
    rel = np.zeros((len(ts), 2))
    j = i[valid]
    rel[valid, 0] = last[valid] - 100 * np.log(p[j] / p[j - 1])
    rel[valid, 1] = prior[valid].sum(axis=1) - 100 * np.log(p[j] / p[j - 5])
    blocks = {
        "baseline": np.empty((len(ts), 0)),
        "session": np.eye(6)[session] * last[:, None],
        "volatility": np.column_stack([high * last, high * prior.mean(axis=1)]),
        "relative": rel,
    }
    for name, feed in daily.items():
        delta = asof(ts, *feed)
        blocks[name] = np.column_stack([delta, np.sign(delta) * last])
    return {
        name: np.column_stack([prior, block, rows[:, 5]])
        for name, block in blocks.items()
    }


def assess(local, history):
    # Three expanding fits, matching the original embargo. Extend the last test by one day.
    first = len(local["baseline"]) - 3 * WEEK - DAY
    scores, models, predictions = {}, {}, {}
    for name, rows in local.items():
        parts = []
        for offset in range(3):
            start = first + offset * WEEK
            end = start + WEEK + (DAY if offset == 2 else 0)
            model = fit(rows[: start - WEEK], history[name])
            parts.append(predict(model, rows[start:end, :-1]))
        predictions[name] = np.concatenate(parts)
        models[name] = model
    y = local["baseline"][first:, -1]
    for key, section in {
        "selection": slice(0, 2 * WEEK),
        "confirmation": slice(2 * WEEK, None),
        "extra_day": slice(-DAY, None),
        "all": slice(None),
    }.items():
        scores[key] = {
            name: metrics(y[section], p[section]) for name, p in predictions.items()
        }
    selected = choose(scores["selection"])
    retained = None
    interval = None
    if selected:
        interval = bootstrap(
            y[2 * WEEK :],
            predictions["baseline"][2 * WEEK :],
            predictions[selected][2 * WEEK :],
        )
        if (
            improves(scores["confirmation"], selected)
            and interval["direction_delta_pp"][0] > 0
        ):
            retained = selected
    return (
        {
            "scores": scores,
            "selected": selected,
            "retained": retained,
            "confirmation_interval": interval,
            "model": models[retained or "baseline"],
        },
        np.column_stack([y, *predictions.values()]),
    )


def improves(table, name):
    ref, row = table["baseline"], table[name]
    return row["correct"] > ref["correct"] and row["mae_bp"] < ref["mae_bp"]


def choose(table):
    return max(
        (n for n in table if improves(table, n)),
        key=lambda n: (table[n]["correct"], -table[n]["mae_bp"]),
        default=None,
    )


def load_inputs():
    OUT.mkdir(exist_ok=True, parents=True)
    log = {}
    parts = {s: [read(s, start) for start, _ in months()] for s in METALS}
    check_manifest([p[2] for values in parts.values() for p in values])
    history = {
        s: tuple(np.concatenate([p[i] for p in parts[s]]) for i in (0, 1))
        for s in METALS
    }
    recent = {s: binance(s, log) for s in METALS}
    old, new = macro(0, log), macro(1, log)
    return log, history, recent, old, new


def main():
    log, history, recent, old, new = load_inputs()
    report = {"sources": log, "markets": {}}
    for s, peer in zip(METALS, reversed(METALS), strict=True):
        local = features(recent[s], recent[peer], new)
        result, values = assess(local, features(history[s], history[peer], old))
        path = OUT / (s + ".csv")
        np.savetxt(
            path,
            np.column_stack([recent[s][0][-len(values) :], values]),
            delimiter=",",
            header="bar_open_ms,actual," + ",".join(local),
            comments="",
            fmt="%.16g",
        )
        report["markets"][s] = result | {"predictions": digest(path.read_bytes())}
        print(s, result)
    (OUT / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
