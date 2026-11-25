"""The simulation kernel and result metrics.

Timing contract (this is what "no lookahead" means here): ``target[i]`` is the position wanted after bar ``i`` has
CLOSED, so it may only use data up to and including bar ``i``. It is executed at the OPEN of bar ``i + 1``. A
position is marked to market on closes. Each fill is moved against you by ``slippage`` (a fraction of price) and
costs ``fee`` (a fraction of the traded notional) per side. The account is fully invested in the signal direction,
compounding, with no leverage. Every position still open on the last bar is closed at that bar's close, with the
same slippage and fee, so a result never depends on an unrealized mark.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numba as nb
import numpy as np
import polars as pl


@nb.njit(cache=True)
def _simulate(
    o: np.ndarray, c: np.ndarray, target: np.ndarray, fee: float, slip: float
) -> tuple[np.ndarray, np.ndarray, int, np.ndarray]:
    n = o.shape[0]
    equity = np.ones(n)
    pos_out = np.zeros(n, dtype=np.int8)
    # trades: entry bar, exit bar, side, entry fill, exit fill, net return of the trade (fees included)
    tr = np.zeros((n, 6))
    nt = 0
    pos = 0
    eq = 1.0
    base = 1.0  # equity just after the entry fee: the position's value is base * (1 + side * (price / entry_fill - 1))
    entry_fill = 1.0
    entry_eq = 1.0
    entry_bar = 0
    for j in range(1, n):
        if eq <= 0.0:  # a short that lost more than the account: the run is over
            equity[j] = 0.0
            continue
        want = int(target[j - 1])
        if want != pos:
            if pos != 0:
                # leave at the open: selling a long or buying back a short moves the fill against us
                px = o[j] * (1.0 - slip) if pos == 1 else o[j] * (1.0 + slip)
                eq = max(base * (1.0 + pos * (px / entry_fill - 1.0)), 0.0) * (1.0 - fee)
                tr[nt, 0] = entry_bar
                tr[nt, 1] = j
                tr[nt, 2] = pos
                tr[nt, 3] = entry_fill
                tr[nt, 4] = px
                tr[nt, 5] = eq / entry_eq - 1.0
                nt += 1
            if want != 0 and eq > 0.0:
                px = o[j] * (1.0 + slip) if want == 1 else o[j] * (1.0 - slip)
                entry_eq = eq
                eq *= 1.0 - fee
                base = eq
                entry_fill = px
                entry_bar = j
            pos = want if eq > 0.0 else 0
        if pos != 0:
            eq = max(base * (1.0 + pos * (c[j] / entry_fill - 1.0)), 0.0)
        equity[j] = eq
        pos_out[j] = pos
    if pos != 0:
        last = n - 1
        px = c[last] * (1.0 - slip) if pos == 1 else c[last] * (1.0 + slip)
        eq = max(base * (1.0 + pos * (px / entry_fill - 1.0)), 0.0) * (1.0 - fee)
        equity[last] = eq
        tr[nt, 0] = entry_bar
        tr[nt, 1] = last
        tr[nt, 2] = pos
        tr[nt, 3] = entry_fill
        tr[nt, 4] = px
        tr[nt, 5] = eq / entry_eq - 1.0
        nt += 1
    return equity, pos_out, nt, tr


@dataclass(frozen=True)
class SimResult:
    equity: np.ndarray
    position: np.ndarray
    trades: pl.DataFrame


def simulate(
    o: np.ndarray, c: np.ndarray, target: np.ndarray, *, fee_bps: float, slippage_bps: float
) -> SimResult:
    """Runs the account. ``target`` is in {-1, 0, 1}; see the module note for when it is executed."""
    o = np.ascontiguousarray(o, dtype=np.float64)
    c = np.ascontiguousarray(c, dtype=np.float64)
    t = np.ascontiguousarray(target, dtype=np.int8)
    if not (o.shape == c.shape == t.shape) or o.ndim != 1:
        raise ValueError("open, close and target must be 1-D arrays of the same length")
    if len(o) < 2:
        raise ValueError("need at least 2 bars")
    if not (np.isfinite(o).all() and np.isfinite(c).all() and (o > 0).all() and (c > 0).all()):
        raise ValueError("prices must be finite and positive")
    if not (0 <= fee_bps <= 500 and 0 <= slippage_bps <= 500):
        raise ValueError("fee and slippage must be between 0 and 500 bps")
    eq, pos, nt, tr = _simulate(o, c, t, fee_bps / 1e4, slippage_bps / 1e4)
    d = tr[:nt]
    trades = pl.DataFrame(
        {
            "entry_bar": d[:, 0].astype(np.int64),
            "exit_bar": d[:, 1].astype(np.int64),
            "side": d[:, 2].astype(np.int8),
            "entry_fill": d[:, 3],
            "exit_fill": d[:, 4],
            "ret": d[:, 5],
        }
    )
    return SimResult(eq, pos, trades)


def max_drawdown(equity: np.ndarray) -> float:
    peak = np.maximum.accumulate(equity)
    return float(np.max(1.0 - equity / peak)) if len(equity) else 0.0


def metrics(res: SimResult, *, bars_per_year: float, buy_hold: float | None = None) -> dict[str, Any]:
    eq = res.equity
    rets = np.diff(eq)[eq[:-1] > 0] / eq[:-1][eq[:-1] > 0] if len(eq) > 1 else np.zeros(0)
    sd = float(np.std(rets, ddof=1)) if len(rets) > 1 else 0.0
    t = res.trades
    n = t.height
    wins = int((t["ret"] > 0).sum()) if n else 0
    gross_win = float(t.filter(pl.col("ret") > 0)["ret"].sum()) if n else 0.0
    gross_loss = float(-t.filter(pl.col("ret") < 0)["ret"].sum()) if n else 0.0
    return {
        "bars": len(eq),
        "total_return": float(eq[-1] / eq[0] - 1.0),
        "max_drawdown": max_drawdown(eq),
        "sharpe": float(np.mean(rets) / sd * math.sqrt(bars_per_year)) if sd > 0 else 0.0,
        "trades": n,
        "win_rate": wins / n if n else None,
        "profit_factor": gross_win / gross_loss if gross_loss > 0 else None,
        "profit_factor_reason": "no losing trades" if gross_win > 0 and gross_loss == 0 else None,
        "avg_trade": float(t["ret"].mean()) if n else None,
        "exposure": float(np.mean(res.position != 0)),
        "buy_hold": buy_hold,
    }


def bars_per_year(tf_ms: int) -> float:
    return 365.0 * 86_400_000 / tf_ms
