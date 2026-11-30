"""Precompute descriptive reference tools from closed, post-holdout exchange data."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np

from insightaxis_api.ledger.enrichment import btc_regime
from insightaxis_api.provenance import candles_sha256
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe


def closed_tail(columns: dict, step: int, lower: int, now: int) -> Bars:
    names = ("ts", "o", "h", "l", "c", "v", "is_closed")
    rows = []
    for ts, o, h, low, c, volume, closed in zip(*(columns[name] for name in names), strict=True):
        if not closed or ts < lower or ts + step > now:
            continue
        if (ts % step or not all(np.isfinite((o, h, low, c, volume)))
                or not 0 < low <= min(o, c) <= max(o, c) <= h or volume < 0):
            rows.clear()
            continue
        if rows and ts - rows[-1][0] != step:
            rows.clear()
        rows.append((ts, o, h, low, c, volume))
    return Bars.from_rows(rows)


def fetch_json(api: str, route: str, params: dict) -> dict:
    with urlopen(api + route + "?" + urlencode(params), timeout=8) as response:
        return json.load(response)


def candles(api: str, symbol: str, tf: Timeframe, limit: int, lower: int, now: int):
    since = max(lower, now // tf.ms * tf.ms - (limit + 1) * tf.ms)
    try:
        result = fetch_json(api, "/api/v1/candles", {"venue": "binance", "symbol": symbol,
                            "timeframe": tf.value, "since": since, "limit": limit + 1, "format": "columns"})
        return closed_tail(result["columns"], tf.ms, since, now), result.get("stale", False)
    except (OSError, ValueError, KeyError, TypeError):
        return Bars.empty(), True


def baseline_engine():
    module_path = str(Path(__file__).resolve().parent / "evidence")
    if module_path not in sys.path:
        sys.path.append(module_path)
    try:
        import simulation
    except ImportError:
        return None
    return simulation


def trend_state(bars: Bars, symbol: str, engine) -> str | None:
    if engine is None or len(bars) < 52:
        return None
    series = engine.CandleSeries(symbol, "um" if ":" in symbol else "spot", "4h",
                                 bars.ts, bars.o, bars.h, bars.l, bars.c, bars.v, bars.buy_volume())
    entries, exits = engine.benchmark_plans(series, "ema")
    resets = exits.intersection(map(int, bars.ts))
    if not resets:
        return None
    # A registered bearish exit resets either possible initial state to flat.
    start = int(np.searchsorted(bars.ts, max(resets)))
    atr = engine.talib.ATR(bars.h, bars.l, bars.c, timeperiod=14)
    stop = None
    for i in range(start, len(bars)):
        can_enter = stop is None
        opening, stamp = bars.o[i], int(bars.ts[i])
        if stop is not None and (opening <= stop or stamp in exits):
            stop = None
        plan = entries.get(stamp)
        if can_enter and plan and opening > plan.stop:
            stop = plan.stop
        if stop is not None:
            stop = None if bars.l[i] <= stop else max(stop, bars.c[i] - 3 * atr[i])
    return "long" if stop is not None else "flat"


def reference_snapshot(api: str, symbols: list[str], lower: int, now: int, model: dict) -> dict:
    engine = baseline_engine()
    fingerprints = {"b0": "5371465db8e18030", "b1": "b5355e12e81f3f77"}
    fingerprint = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()[:16]

    def metric_receipt(symbol, bars, step, ident, source="Exchange candles", engine_id=fingerprint):
        return {"id": ident, "source": source, "n": len(bars), "symbol": symbol,
                "first": int(bars.ts[0]) if len(bars) else None,
                "last": int(bars.ts[-1]) + step if len(bars) else None, "fingerprint": engine_id,
                "provenance": {"data_sha256": candles_sha256(bars)} if len(bars) else None}

    def snapshot(symbol: str) -> dict:
        bars, stale = candles(api, symbol, Timeframe.H4, 720, lower, now)
        daily, daily_stale = candles(api, symbol, Timeframe.D1, 120, lower, now)
        b0 = metric_receipt(symbol, daily, Timeframe.D1.ms, "B0-1d", "Benchmark", fingerprints["b0"])
        b1 = metric_receipt(symbol, bars, Timeframe.H4.ms, "B1-EMA-4h", "Benchmark", fingerprints["b1"])
        market = metric_receipt(symbol, daily, Timeframe.D1.ms, "market-context")
        volatility = low_distance = high_distance = None
        volatility_n = 0
        if len(daily) >= 30:
            close = daily.c[-1]
            low_distance = float(daily.l[-30:].min() / close - 1)
            high_distance = float(daily.h[-30:].max() / close - 1)
        if len(daily) >= 61 and engine is not None:
            windows = engine.rolling_volatility(daily.c, 30)[30:]
            volatility_n = len(windows) - 1
            volatility = float(np.count_nonzero(windows[:-1] <= windows[-1]) / volatility_n)
        derivative = None
        if ":" in symbol:
            try:
                data = fetch_json(api, "/api/v1/derivatives", {"venue": "binance", "symbol": symbol})
                if data.get("available"):
                    funding, interest = data.get("funding_rate"), data.get("open_interest")
                    derivative = {"funding": funding, "open_interest": interest, "interest_at": data.get("open_interest_ts"),
                                  "meta": {"id": "binance-perpetual-snapshot", "source": "Exchange derivatives",
                                           "n": int(funding is not None or interest is not None), "first": now,
                                           "last": now, "fingerprint": fingerprint}}
            except (OSError, ValueError, KeyError, TypeError):
                pass
        return {"symbol": symbol, "meta": market, "regime": btc_regime(daily, now),
                "volatility_percentile": volatility, "volatility_n": volatility_n,
                "low_distance": low_distance, "high_distance": high_distance,
                "stale": daily_stale or market["last"] is None or now - market["last"] >= 2 * Timeframe.D1.ms,
                "derivative": derivative, "baselines": [
                    {"meta": b0, "state": "long" if len(daily) else None},
                    {"meta": b1, "state": trend_state(bars, symbol, engine),
                     "stale": stale or b1["last"] is None or now - b1["last"] >= 2 * Timeframe.H4.ms}]}

    with ThreadPoolExecutor(max_workers=4) as executor:
        rows = list(executor.map(snapshot, symbols))
    return {"checked_at": now, "rows": rows, "risk_model": model}
