"""Single runs and walk-forward optimisation.

Walk-forward: roll a window across the data. In each fold the parameters are chosen using the TRAIN bars only, then
traded on the next TEST bars, which the choice never saw. The out-of-sample result is the test folds chained end to
end. Every fold starts flat. Signals come from indicators computed over the bars up to the end of the window, which
is allowed because they are causal (checked by test), so a test bar's signal can use train bars as warm-up.
"""

from __future__ import annotations

import itertools
import math
from typing import Any

import numpy as np

from ..ledger.risk import bootstrap_risk
from .engine import SimResult, bars_per_year, metrics, simulate
from .strategies import STRATEGIES, signal

MAX_COMBOS = 300
MAX_FOLDS = 60
MIN_TRAIN_TRADES = 5
SCORES = ("sharpe", "total_return", "profit_factor")


def grid_combos(strategy_id: str, grid: dict[str, list[float]]) -> list[dict[str, float]]:
    s = STRATEGIES[strategy_id]
    unknown = set(grid) - set(s.params)
    if unknown:
        raise ValueError(f"unknown parameters {sorted(unknown)} for {strategy_id}")
    keys = list(grid)
    if any(not values for values in grid.values()):
        raise ValueError("empty parameter grid")
    if math.prod(len(values) for values in grid.values()) > MAX_COMBOS:
        raise ValueError(f"at most {MAX_COMBOS} parameter combinations")
    return (
        [dict(zip(keys, vals, strict=True)) for vals in itertools.product(*(grid[k] for k in keys))]
        if keys
        else [{}]
    )


def _score(m: dict[str, Any], by: str) -> float:
    if m["trades"] < MIN_TRAIN_TRADES:
        return -math.inf
    if by == "profit_factor" and m["profit_factor_reason"] == "no losing trades":
        return 1e9
    v = m[by]
    return -math.inf if v is None or (isinstance(v, float) and math.isnan(v)) else float(min(v, 1e9))


def _slice(bars: dict[str, np.ndarray], a: int, b: int) -> dict[str, np.ndarray]:
    return {k: v[a:b] for k, v in bars.items()}


def run_single(
    bars: dict[str, np.ndarray],
    strategy_id: str,
    params: dict[str, float],
    *,
    allow_short: bool,
    fee_bps: float,
    slippage_bps: float,
    tf_ms: int,
) -> tuple[SimResult, dict[str, Any]]:
    tgt = signal(strategy_id, bars, params, allow_short)
    res = simulate(bars["o"], bars["c"], tgt, fee_bps=fee_bps, slippage_bps=slippage_bps)
    return res, metrics(
        res, bars_per_year=bars_per_year(tf_ms), buy_hold=float(bars["c"][-1] / bars["c"][0] - 1.0)
    )


def walk_forward(
    bars: dict[str, np.ndarray],
    strategy_id: str,
    grid: dict[str, list[float]],
    *,
    train: int,
    test: int,
    by: str,
    allow_short: bool,
    fee_bps: float,
    slippage_bps: float,
    tf_ms: int,
) -> dict[str, Any]:
    if by not in SCORES:
        raise ValueError(f"score must be one of {SCORES}")
    n = len(bars["c"])
    if train < 30 or test < 10:
        raise ValueError("train needs at least 30 bars and test at least 10")
    combos = grid_combos(strategy_id, grid)
    starts = list(range(0, n - train - test + 1, test))
    if not starts:
        raise ValueError("not enough bars for one train + test window")
    if len(starts) > MAX_FOLDS:
        raise ValueError(f"at most {MAX_FOLDS} folds; use larger test windows")
    bpy = bars_per_year(tf_ms)
    folds: list[dict[str, Any]] = []
    eq_chain = [1.0]
    oos_index = [starts[0] + train]
    oos_trades = []
    for s in starts:
        tr_end, te_end = s + train, s + train + test
        # Choose on train only. Signals are computed on bars up to the train end.
        win_train = _slice(bars, s, tr_end)
        best, best_score, best_m = combos[0], -math.inf, None
        valid_grid = False
        for p in combos:
            try:
                tgt = signal(strategy_id, win_train, p, allow_short)
            except ValueError:
                continue
            valid_grid = True
            m = metrics(
                simulate(win_train["o"], win_train["c"], tgt, fee_bps=fee_bps, slippage_bps=slippage_bps),
                bars_per_year=bpy,
            )
            sc = _score(m, by)
            if sc > best_score:
                best, best_score, best_m = p, sc, m
        # Trade the test bars. The warm-up is the train window; the account starts flat on the first test bar.
        if not valid_grid:
            raise ValueError("no valid parameter combinations")
        win = _slice(bars, s, te_end)
        # A valid grid can still fail the training trade minimum. Do not trade an arbitrary first row.
        tgt = (
            signal(strategy_id, win, best, allow_short)[train:]
            if best_m is not None
            else np.zeros(test, dtype=np.int8)
        )
        sim = simulate(win["o"][train:], win["c"][train:], tgt, fee_bps=fee_bps, slippage_bps=slippage_bps)
        m_test = metrics(sim, bars_per_year=bpy, buy_hold=float(win["c"][-1] / win["c"][train] - 1.0))
        eq_chain.extend((eq_chain[-1] * sim.equity[1:]).tolist())
        oos_index.extend(range(tr_end + 1, te_end))
        oos_trades.append(
            sim.trades.with_columns(
                entry_bar=sim.trades["entry_bar"] + s + train, exit_bar=sim.trades["exit_bar"] + s + train
            )
        )
        folds.append(
            {
                "train": [s, tr_end - 1],
                "test": [tr_end, te_end - 1],
                "params": best if best_m is not None else {},
                "train_score": None if best_score == -math.inf else best_score,
                "train_metrics": best_m,
                "test_metrics": m_test,
                "selected": best_score != -math.inf,
            }
        )
    eq = np.asarray(eq_chain)
    import polars as pl

    allt = pl.concat(oos_trades) if oos_trades else pl.DataFrame()
    oos = metrics(SimResult(eq, np.zeros(len(eq), dtype=np.int8), allt), bars_per_year=bpy)
    first_test = starts[0] + train
    oos["buy_hold"] = float(bars["c"][starts[-1] + train + test - 1] / bars["c"][first_test] - 1.0)
    oos["exposure"] = float(np.mean([f["test_metrics"]["exposure"] for f in folds]))
    return {
        "folds": folds,
        "oos": oos,
        "risk_simulation": bootstrap_risk(allt["ret"].to_list(), basis="entry equity"),
        "oos_equity": eq.tolist(),
        "oos_index": oos_index,
        "combos": len(combos),
    }
