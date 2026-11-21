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

    macd, signal, hist = talib.MACD(close, fastperiod=12, slowperiod=26, signalperiod=9)
    fixture = {
        "talib_version": talib.__version__,
        "close": [float(v) for v in close],
        "WMA_10": clean(talib.WMA(close, 10)),
        "WMA_21": clean(talib.WMA(close, 21)),
        "EMA_20": clean(talib.EMA(close, 20)),
        "RSI_14": clean(talib.RSI(close, 14)),
        "MACD_12_26_9": {"macd": clean(macd), "signal": clean(signal), "hist": clean(hist)},
    }
    out = Path(__file__).with_name("talib-parity.json")
    out.write_text(json.dumps(fixture), encoding="utf-8")
    print(f"wrote {out} ({n} bars, TA-Lib {talib.__version__})")


if __name__ == "__main__":
    main()
