"""Signal generators. Each returns ``target`` in {-1, 0, 1}: the position wanted AFTER each bar closes.

Every value at index ``i`` uses bars ``0..i`` only. The tests check this by truncation: the signal on a prefix must
equal the same prefix of the signal on the full series.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import numba as nb
import numpy as np
import talib


@dataclass(frozen=True)
class Strategy:
    id: str
    name: str
    #: parameter name -> (default, minimum, maximum)
    params: dict[str, tuple[float, float, float]]
    fn: Callable[..., np.ndarray]
    doc: str


@nb.njit(cache=True)
def _rsi_state(rsi: np.ndarray, low: float, high: float, short: bool) -> np.ndarray:
    n = rsi.shape[0]
    out = np.zeros(n, dtype=np.int8)
    pos = 0
    for i in range(n):
        x = rsi[i]
        if np.isnan(x):
            out[i] = 0
            continue
        if pos == 0:
            if x < low:
                pos = 1
            elif short and x > high:
                pos = -1
        elif pos == 1 and x >= 50.0:
            pos = 0
        elif pos == -1 and x <= 50.0:
            pos = 0
        out[i] = pos
    return out


@nb.njit(cache=True)
def _donchian(
    h: np.ndarray, low: np.ndarray, c: np.ndarray, n_in: int, n_out: int, short: bool
) -> np.ndarray:
    n = c.shape[0]
    out = np.zeros(n, dtype=np.int8)
    pos = 0
    for i in range(n):
        if i >= n_in and i >= n_out:
            hi = h[i - n_in : i].max()  # the n_in bars BEFORE bar i
            lo_in = low[i - n_in : i].min()
            lo = low[i - n_out : i].min()
            hi_out = h[i - n_out : i].max()
            if pos == 0:
                if c[i] > hi:
                    pos = 1
                elif short and c[i] < lo_in:
                    pos = -1
            elif pos == 1 and c[i] < lo:
                pos = 0
                if short and c[i] < lo_in:
                    pos = -1
            elif pos == -1 and c[i] > hi_out:
                pos = 0
                if c[i] > hi:
                    pos = 1
        out[i] = pos
    return out


@nb.njit(cache=True)
def _supertrend(h: np.ndarray, low: np.ndarray, c: np.ndarray, atr: np.ndarray, mult: float) -> np.ndarray:
    n = c.shape[0]
    out = np.zeros(n, dtype=np.int8)
    fub = np.nan
    flb = np.nan
    d = 0
    for i in range(n):
        if np.isnan(atr[i]):
            continue
        mid = (h[i] + low[i]) / 2.0
        ub = mid + mult * atr[i]
        lb = mid - mult * atr[i]
        if np.isnan(fub):
            fub, flb, d = ub, lb, 1 if c[i] >= mid else -1
        else:
            fub = ub if (ub < fub or c[i - 1] > fub) else fub
            flb = lb if (lb > flb or c[i - 1] < flb) else flb
            if d == 1 and c[i] < flb:
                d = -1
            elif d == -1 and c[i] > fub:
                d = 1
        out[i] = d
    return out


def ema_cross(
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    *,
    fast: float,
    slow: float,
    allow_short: bool = False,
) -> np.ndarray:
    f, s = talib.EMA(c, int(fast)), talib.EMA(c, int(slow))
    ok = ~(np.isnan(f) | np.isnan(s))
    out = np.zeros(len(c), dtype=np.int8)
    out[ok & (f > s)] = 1
    if allow_short:
        out[ok & (f < s)] = -1
    return out


def rsi_reversion(
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    *,
    period: float,
    low_level: float,
    high_level: float,
    allow_short: bool = False,
) -> np.ndarray:
    return _rsi_state(talib.RSI(c, int(period)), float(low_level), float(high_level), bool(allow_short))


def donchian(
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    *,
    entry: float,
    exit: float,
    allow_short: bool = False,
) -> np.ndarray:
    return _donchian(h, low, c, int(entry), int(exit), bool(allow_short))


def supertrend(
    o: np.ndarray,
    h: np.ndarray,
    low: np.ndarray,
    c: np.ndarray,
    *,
    period: float,
    mult: float,
    allow_short: bool = False,
) -> np.ndarray:
    d = _supertrend(h, low, c, talib.ATR(h, low, c, int(period)), float(mult))
    return d if allow_short else np.maximum(d, 0).astype(np.int8)


STRATEGIES: dict[str, Strategy] = {
    s.id: s
    for s in (
        Strategy(
            "ema_cross",
            "EMA cross",
            {"fast": (9, 2, 100), "slow": (21, 3, 300)},
            ema_cross,
            "Long while the fast EMA is above the slow EMA.",
        ),
        Strategy(
            "rsi_reversion",
            "RSI mean reversion",
            {"period": (14, 2, 50), "low_level": (30, 5, 45), "high_level": (70, 55, 95)},
            rsi_reversion,
            "Buy when RSI falls under the low level, leave when it returns to 50.",
        ),
        Strategy(
            "donchian",
            "Donchian breakout",
            {"entry": (20, 3, 300), "exit": (10, 2, 300)},
            donchian,
            "Buy a close above the previous entry-period high, leave under the exit-period low.",
        ),
        Strategy(
            "supertrend",
            "Supertrend",
            {"period": (10, 2, 50), "mult": (3, 0.5, 10)},
            supertrend,
            "Long while the Supertrend is up.",
        ),
    )
}


def signal(
    strategy_id: str, bars: dict[str, np.ndarray], params: dict[str, Any], allow_short: bool
) -> np.ndarray:
    s = STRATEGIES[strategy_id]
    clean: dict[str, float] = {}
    for k, (d, lo, hi) in s.params.items():
        v = float(params.get(k, d))
        if not (lo <= v <= hi):
            raise ValueError(f"{k} must be between {lo:g} and {hi:g}")
        clean[k] = v
    if strategy_id == "ema_cross" and clean["fast"] >= clean["slow"]:
        raise ValueError("fast must be smaller than slow")
    o, h, low, c = (np.ascontiguousarray(bars[k], dtype=np.float64) for k in ("o", "h", "l", "c"))
    return s.fn(o, h, low, c, **clean, allow_short=allow_short)
