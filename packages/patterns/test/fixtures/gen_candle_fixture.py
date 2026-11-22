"""TA-Lib reference for the one candlestick pattern whose definition is threshold-free: engulfing.

TA-Lib's CDLENGULFING returns +/-100 when the body strictly engulfs the previous opposite-coloured body,
and +/-80 when the bodies share an exact endpoint. Our rule is the strict one, so it must equal the +/-100 set.
The other candlestick patterns use averaging windows in TA-Lib and are not comparable; they are covered by
hand-built examples in candles.test.ts.

    uv run --project apps/api python packages/patterns/test/fixtures/gen_candle_fixture.py
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import talib


def main() -> None:
    rng = np.random.default_rng(20261123)
    n = 4000
    close = np.empty(n)
    open_ = np.empty(n)
    price = 100.0
    for i in range(n):
        # Gaps between bars, so opens differ from the previous close and bodies overlap in varied ways.
        open_[i] = price * (1 + rng.normal(0, 0.003))
        close[i] = open_[i] * (1 + rng.normal(0, 0.006))
        price = close[i]
    high = np.maximum(open_, close) * (1 + rng.random(n) * 0.002)
    low = np.minimum(open_, close) * (1 - rng.random(n) * 0.002)
    # A handful of exact ties, to exercise the +/-80 variant.
    for i in range(50, n, 400):
        open_[i] = close[i - 1]
    eng = talib.CDLENGULFING(open_, high, low, close)
    fixture = {
        "talib_version": talib.__version__,
        "open": [float(v) for v in open_],
        "high": [float(v) for v in high],
        "low": [float(v) for v in low],
        "close": [float(v) for v in close],
        "CDLENGULFING": [int(v) for v in eng],
    }
    out = Path(__file__).with_name("candles-talib.json")
    out.write_text(json.dumps(fixture, separators=(",", ":")))
    print("wrote", out, out.stat().st_size, "bytes;", int((eng == 100).sum()), "bullish,", int((eng == -100).sum()), "bearish,", int((np.abs(eng) == 80).sum()), "weak")


if __name__ == "__main__":
    main()
