"""Generate the TA-Lib parity fixture used by the TypeScript streaming tests.

Run from the repo root:
    uv run --project apps/api python packages/indicators/test/fixtures/gen_talib_fixture.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import talib


def clean(a: np.ndarray) -> list[float | None]:
    return [None if math.isnan(v) else float(v) for v in a]


def main() -> None:
    rng = np.random.default_rng(20261121)
    n = 3000
    # Geometric random walk around 60k with occasional flat runs (zero changes).
    steps = rng.normal(0.0, 0.004, n)
    steps[rng.random(n) < 0.03] = 0.0
    close = 60000.0 * np.exp(np.cumsum(steps))
    open_ = np.concatenate([[close[0]], close[:-1]])
    wick = rng.random(n) * 0.003
    high = np.maximum(open_, close) * (1 + wick)
    low = np.minimum(open_, close) * (1 - rng.random(n) * 0.003)
    volume = np.round(rng.random(n) * 50 + 1, 3)
    volume[rng.random(n) < 0.02] = 0.0

    macd, signal, hist = talib.MACD(close, fastperiod=12, slowperiod=26, signalperiod=9)
    bb_u, bb_m, bb_l = talib.BBANDS(close, timeperiod=20, nbdevup=2, nbdevdn=2, matype=0)
    fixture = {
        "talib_version": talib.__version__,
        "open": [float(v) for v in open_],
        "high": [float(v) for v in high],
        "low": [float(v) for v in low],
        "close": [float(v) for v in close],
        "volume": [float(v) for v in volume],
        "SMA_20": clean(talib.SMA(close, 20)),
        "WMA_10": clean(talib.WMA(close, 10)),
        "WMA_21": clean(talib.WMA(close, 21)),
        "EMA_20": clean(talib.EMA(close, 20)),
        "KAMA_10": clean(talib.KAMA(close, 10)),
        "KAMA_30": clean(talib.KAMA(close, 30)),
        "T3_5_0.7": clean(talib.T3(close, 5, 0.7)),
        "T3_10_0.5": clean(talib.T3(close, 10, 0.5)),
        "RSI_14": clean(talib.RSI(close, 14)),
        "MACD_12_26_9": {"macd": clean(macd), "signal": clean(signal), "hist": clean(hist)},
        "ATR_14": clean(talib.ATR(high, low, close, 14)),
        "ATR_10": clean(talib.ATR(high, low, close, 10)),
        "BBANDS_20_2": {"upper": clean(bb_u), "mid": clean(bb_m), "lower": clean(bb_l)},
        "ADX_14": clean(talib.ADX(high, low, close, 14)),
        "PLUS_DI_14": clean(talib.PLUS_DI(high, low, close, 14)),
        "MINUS_DI_14": clean(talib.MINUS_DI(high, low, close, 14)),
        "ADX_7": clean(talib.ADX(high, low, close, 7)),
        "OBV": clean(talib.OBV(close, volume)),
    }
    out = Path(__file__).with_name("talib-parity.json")
    out.write_text(json.dumps(fixture), encoding="utf-8")
    print(f"wrote {out} ({n} bars, TA-Lib {talib.__version__}, {out.stat().st_size // 1024} KiB)")


if __name__ == "__main__":
    main()
