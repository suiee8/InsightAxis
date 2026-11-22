"""Reference fixture for the indicators that are not in the main TA-Lib parity file.

TA-Lib 0.8.3 ships ALMA, HMA, ZLEMA, SUPERTREND, KC and VWAP, so those are checked against the C
library instead of against code written by the same author as the TypeScript. Run from the repo root:

    uv run --project apps/api python packages/indicators/test/fixtures/gen_reference_fixture.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import talib

DAY_MS = 86_400_000
BAR_MS = 300_000  # 5-minute bars, so 3000 bars cross about 10 UTC days


def clean(a: np.ndarray) -> list[float | None]:
    return [None if math.isnan(v) else float(v) for v in a]


def main() -> None:
    rng = np.random.default_rng(20261122)
    n = 3000
    steps = rng.normal(0.0, 0.004, n)
    steps[rng.random(n) < 0.03] = 0.0
    close = 60000.0 * np.exp(np.cumsum(steps))
    open_ = np.concatenate([[close[0]], close[:-1]])
    high = np.maximum(open_, close) * (1 + rng.random(n) * 0.003)
    low = np.minimum(open_, close) * (1 - rng.random(n) * 0.003)
    volume = np.round(rng.random(n) * 50 + 1, 3)  # always > 0: a session never starts empty
    # Start part-way through a UTC day so the first session is short and the others are whole.
    t0 = 20_000 * DAY_MS + 7 * 3_600_000 + 25 * 60_000
    t = t0 + np.arange(n, dtype=np.int64) * BAR_MS

    # Session VWAP: TA-Lib's VWAP is cumulative over the range it is given, so each UTC day is
    # passed on its own, which is the documented way to get a session VWAP from it.
    day = t // DAY_MS
    vwap = np.full(n, np.nan)
    for d in np.unique(day):
        idx = np.where(day == d)[0]
        vwap[idx] = talib.VWAP(high[idx], low[idx], close[idx], volume[idx])

    st10 = talib.SUPERTREND(high, low, close, 10, 3.0)
    st7 = talib.SUPERTREND(high, low, close, 7, 2.0)
    kc_u, kc_m, kc_l = talib.KC(high, low, close, 20, 10, 2.0)

    fixture = {
        "talib_version": talib.__version__,
        "t": [int(x) for x in t],
        "open": [float(v) for v in open_],
        "high": [float(v) for v in high],
        "low": [float(v) for v in low],
        "close": [float(v) for v in close],
        "volume": [float(v) for v in volume],
        "ALMA_9_6_0.85": clean(talib.ALMA(close, 9, 6.0, 0.85)),
        "ALMA_21_4_0.7": clean(talib.ALMA(close, 21, 4.0, 0.7)),
        "ALMA_10_6_0.85": clean(talib.ALMA(close, 10, 6.0, 0.85)),
        "HMA_9": clean(talib.HMA(close, 9)),
        "HMA_21": clean(talib.HMA(close, 21)),
        "HMA_50": clean(talib.HMA(close, 50)),
        "ZLEMA_5": clean(talib.ZLEMA(close, 5)),
        "ZLEMA_21": clean(talib.ZLEMA(close, 21)),
        "ZLEMA_50": clean(talib.ZLEMA(close, 50)),
        "SUPERTREND_10_3": {"line": clean(st10[0]), "trend": [int(x) for x in st10[1]]},
        "SUPERTREND_7_2": {"line": clean(st7[0]), "trend": [int(x) for x in st7[1]]},
        "KC_20_10_2": {"upper": clean(kc_u), "middle": clean(kc_m), "lower": clean(kc_l)},
        "VWAP_SESSION": clean(vwap),
    }
    out = Path(__file__).with_name("reference-talib.json")
    out.write_text(json.dumps(fixture, separators=(",", ":")))
    print("wrote", out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
