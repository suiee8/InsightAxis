"""Exploratory slower signals. Metal quotes supply forecasts, never overnight profit claims."""

import json
from collections import defaultdict
from datetime import date

import numpy as np
from expanded_execution import fills
from expanded_history import CRYPTO, METALS, MINUTE, OUT, UNTIL
from expanded_inputs import RECENT, features, inputs, years
from expanded_models import TEST_YEARS, calibrate, stack
from expanded_scores import account, execute, summary, write
from quant_archive import DAY, INTERVALS, epoch

SWING = OUT / "swing"
STEP = INTERVALS["4h"]
HORIZONS = (24, 72)


def panel(symbol, feed, year):
    metal = symbol in METALS
    _, series, _events = inputs(feed, symbol, year)
    a = series["4h"]
    good, x, atr, rules = features(a, STEP, metal)
    t = a[:, 0].astype(np.int64) + STEP
    good &= (t >= epoch(date(year, 1, 1))) & (t < epoch(date(year + 1, 1, 1)))
    if year == 2026:
        good &= t >= epoch(date(2026, 11, 25))
    if metal:
        good &= ((t // DAY + 3) % 7 < 5) & (t % DAY < 20 * 3600000)
    valid = t[good]
    price = a[good, 4]
    y = {}
    for hrs in HORIZONS:
        ready = valid + hrs * 3600000
        idx = np.searchsorted(t, ready)
        idx = np.minimum(idx, len(t) - 1)
        # The future mask is used solely to score forecasts. It is never an entry rule.
        y[str(hrs)] = np.where(t[idx] == ready, np.log(a[idx, 4] / price), np.nan)
    return {
        "t": valid,
        "x": x[good],
        "atr": atr[good],
        "price": price,
        "breakout": rules[good, 0],
        **y,
    }


def pair_features(left, right):
    # Only an already closed, synchronized observation is allowed.
    _, i, j = np.intersect1d(
        left["t"], right["t"], assume_unique=True, return_indices=True
    )
    data = {k: v[i] for k, v in left.items()}
    cols = [0, 2, 4, 6, 7, 11, 12, 17]
    a = left["x"][i][:, cols]
    b = right["x"][j][:, cols]
    data["x"] = np.column_stack([data["x"], b, a - b])
    data["peer"] = np.sign(right["x"][j, 12])
    return data


def forecast(past, current, cutoff, hrs):
    from sklearn.ensemble import HistGradientBoostingRegressor

    y = past[str(hrs)]
    unit = np.maximum(0.001, past["atr"] / past["price"] * np.sqrt(hrs / 4))
    scale = np.maximum(0.001, current["atr"] / current["price"] * np.sqrt(hrs / 4))
    split = cutoff - 365 * DAY
    ready = past["t"] + hrs * 3600000
    learn = (ready < split - DAY) & np.isfinite(y)
    cal = (past["t"] >= split) & (ready < cutoff - DAY) & np.isfinite(y)
    if int(learn.sum()) < 100 or int(cal.sum()) < 50 or min(current["t"]) < cutoff:
        raise ValueError("Invalid forecast windows")
    target = np.clip(y / unit, -4, 4)
    z = past["x"][learn]
    mu, sd = z.mean(0), np.maximum(z.std(0), 1e-6)
    z = np.clip((z - mu) / sd, -5, 5)
    check = np.clip((np.vstack([past["x"][cal], current["x"]]) - mu) / sd, -5, 5)
    base = target[learn].mean()
    beta = np.linalg.solve(
        z.T @ z + np.eye(z.shape[1]) * (0.05 * len(z)), z.T @ (target[learn] - base)
    )
    tree = HistGradientBoostingRegressor(
        learning_rate=0.05,
        max_iter=60,
        max_depth=3,
        max_leaf_nodes=7,
        l2_regularization=10.0,
        min_samples_leaf=max(80, len(z) // 300),
        early_stopping=False,
        random_state=104729,
    )
    tree.fit(z, target[learn])
    outputs = {}
    m = int(cal.sum())
    for key, raw in [
        ("paired_ridge", base + check @ beta),
        ("paired_boost", tree.predict(check)),
    ]:
        p, proof = calibrate(raw[:m], target[cal], (y[cal] > 0).astype(float), raw[m:])
        outputs[key] = (p[:, 0] * scale, p[:, 1], proof["valid"])
    return outputs, {
        "train": int(learn.sum()),
        "calibration": m,
        "prior": float(np.mean(y[cal] > 0)),
        "last_label": int(ready[cal].max()),
        "cutoff": cutoff,
    }


def directional(rows, hrs, predictions, info):
    test = rows[str(hrs)]
    good = np.isfinite(test) & (test != 0)
    y = test[good]
    for name, (returns, p, valid) in predictions.items():
        selected = (
            (np.abs(returns[good]) > 0.0048) & (np.abs(p[good] - 0.5) >= 0.05) & valid
        )
        direction = np.sign(p[good] - 0.5)
        yield {
            "model": name,
            "n": len(y),
            "calibrated": valid,
            "mae_bp": float(np.mean(np.abs(y - returns[good])) * 10000)
            if len(y)
            else None,
            "zero_mae_bp": float(np.mean(np.abs(y)) * 10000) if len(y) else None,
            "accuracy_pct": float(100 * np.mean(direction == np.sign(y)))
            if len(y)
            else None,
            "brier": float(np.mean((p[good] - (y > 0)) ** 2)) if len(y) else None,
            "prior_brier": float(np.mean((info["prior"] - (y > 0)) ** 2))
            if len(y)
            else None,
            "strong_count": int(selected.sum()),
            "strong_accuracy_pct": float(
                100 * np.mean(direction[selected] == np.sign(y[selected]))
            )
            if selected.any()
            else None,
            **info,
        }


def choose(data, predictions, metal):
    trend = np.sign(data["x"][:, 12])
    aligned = (data["peer"] == trend) & (np.sign(data["x"][:, 4]) == trend)
    selections = {
        "aligned_trend": np.where(aligned, trend, 0),
        "confirmed_breakout": np.where(aligned, data["breakout"], 0),
    }
    for name, (returns, p, valid) in predictions.items():
        signal = np.where(
            (returns >= 0.0048) & (p >= 0.55),
            1,
            np.where((returns <= -0.0048) & (p <= 0.45), -1, 0),
        )
        selections[name] = signal if valid else np.zeros(len(trend))
    for name, signal in selections.items():
        yield name, signal if metal else np.maximum(signal, 0)


def run(markets):
    series = {s: {} for s in markets}
    metal = markets == METALS
    feeds = ["oanda", "dukascopy", RECENT] if metal else ["binance", RECENT]
    for feed in feeds:
        for year in years(feed):
            one, two = [panel(s, feed, year) for s in markets]
            series[markets[0]][year] = pair_features(one, two)
            series[markets[1]][year] = pair_features(two, one)
    predictions = []
    tests = []
    for symbol in markets:
        portfolios = defaultdict(account)
        for year in TEST_YEARS:
            if year == 2026:
                portfolios.clear()
            current = series[symbol][year]
            past = stack([r for y, r in series[symbol].items() if y < year])
            cutoff = epoch(UNTIL if year == 2026 else date(year, 1, 1))
            tradeable = not metal or year == 2026
            if tradeable:
                feed = RECENT if year == 2026 else "binance"
                minutes, _, funding = inputs(feed, symbol, year)
            for hrs in HORIZONS:
                forecasts, info = forecast(past, current, cutoff, hrs)
                scope = {"symbol": symbol, "year": year, "hours": hrs}
                predictions.extend(
                    scope | item for item in directional(current, hrs, forecasts, info)
                )
                if not tradeable:
                    continue
                t = current["t"]
                end = t + hrs * 3600000 + MINUTE
                book = {"t": t, "x": current["x"]}
                for side in (1, -1) if metal else (1,):
                    book["long" if side == 1 else "short"] = fills(
                        minutes,
                        t,
                        end,
                        1.4 * current["atr"],
                        side,
                        funding,
                        np.empty((0, 5)),
                        False,
                        0.01,
                        MINUTE,
                    )
                for name, choices in choose(current, forecasts, metal):
                    trades = execute(book, name, choices, None, portfolios[hrs, name])
                    tests.append(scope | {"policy": name} | summary(trades))
                    (SWING / f"{symbol}-{year}-{hrs}-{name}.json").write_text(
                        json.dumps(trades, allow_nan=False)
                    )
            print(symbol, year, "complete", flush=True)
            if tradeable:
                del minutes
    return predictions, tests


if __name__ == "__main__":
    SWING.mkdir(exist_ok=True, parents=True)
    a, b = run(CRYPTO)
    c, d = run(METALS)
    write(SWING / "forecasts.csv", a + c)
    write(SWING / "exchange.csv", b + d)
