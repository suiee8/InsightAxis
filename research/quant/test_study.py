"""Reversal fills, shared-calendar separation and inference independence."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
import os

from .overlay import (
    BASE,
    FREE,
    VARIANTS,
    allocations,
    choose,
    corrections,
    evaluate,
    paired_growth,
    reversal_trades,
    train_payoff,
)
from .panel import STEP, TAIL, blocks
from .study import start_end


def market(n=3200):
    i = np.arange(n)
    rows = pd.DataFrame(
        dict(
            i=i,
            close_time=(i + 1) * STEP,
            end=(i + 13) * STEP,
            eligible=True,
            baseline=np.where(i % 10 < 5, 1, -1),
            sigma=0.01,
            er=0.3,
            adx=0.4,
            hurst=0.5,
            regime="trend",
            vol_rank=0.4,
            innovation=np.cos(i),
            rsi=np.sin(i),
            wave_dir=1,
            confidence=0.5,
            pattern_dir=0,
        )
    )
    rows["1d_trend"], rows["1w_trend"] = 1, 0
    price = 100 + np.sin(i * 0.3)
    return rows, np.column_stack([price, price + 1, price - 1, price + 0.2])


def test_flip_compounds_both_fills_and_scheduled_exit():
    rows, prices = market(5)
    rows["baseline"] = [1, 1, -1, -1, 1]
    prices[:, 0] = [140, 100, 110, 125, 105]
    prices[:, 3] = [150, 105, 118, 120, 100]
    weights = np.array([0.5, 0.9, 0.25, 0.7, 1.0])
    trades = reversal_trades(prices, rows, weights, FREE)
    assert [t["entry"] for t in trades] == [100, 125]
    assert [t["exit"] for t in trades] == [3, 4]
    assert trades[0]["ret"] == pytest.approx(0.125)
    assert trades[1]["ret"] == pytest.approx(0.05)
    metrics = evaluate(prices, 0, 4, trades, FREE)
    assert metrics["total_return"] == pytest.approx(1.125 * 1.05 - 1)
    assert metrics["turnover"] == 1.5
    completed = reversal_trades(prices, rows, weights, BASE, liquidate=False)
    assert len(completed) == 1 and completed[0]["ret"] < trades[0]["ret"]
    assert completed[0]["entry"] == pytest.approx(100.04)
    with pytest.raises(ValueError):
        reversal_trades(prices, rows.drop(index=2), np.ones(4))


def test_synchronized_labels_with_staggered_history():
    rows, _ = market()
    data = pd.concat([rows.assign(asset=0), rows.iloc[100:].assign(asset=1), rows.iloc[300:].assign(asset=2)])
    data = data.sort_values(["close_time", "asset"])
    first, last = 2700 * STEP, 3100 * STEP
    assert start_end(rows, first, last) == (2699, 3099)
    fit, parts = blocks(None, data, "pool", first, last)
    assert set(fit.asset) == {0, 1, 2}
    assert fit.end.max() + STEP < first - 2 * TAIL
    previous = fit
    for part in parts.values():
        assert previous.end.max() + STEP < part.close_time.min()
        assert set(part.asset) == {0, 1}
        previous = part
    assert parts["test"].end.max() <= last
    small, _ = blocks(None, data, "pair", first, last)
    pd.testing.assert_frame_equal(small, fit[fit.asset < 2])


@pytest.mark.skipif(os.getenv("INSIGHTAXIS_OFFLINE_REFIT") != "1", reason="optional historical refit")
def test_payoff_uses_only_resolved_prefix_and_allocation_is_causal():
    rows, prices = market()
    run = SimpleNamespace(prices=[prices], frames=[rows])
    cutoff = 1900 * STEP
    model, audit = train_payoff(run, 1, cutoff)
    assert audit["last_label"] + STEP < cutoff
    sample = rows.iloc[1900:2150].copy()
    q = np.zeros((250, 3, 5))
    before = allocations(sample, q, model)
    prices[1899:] *= 10
    rows.loc[1899:, "baseline"] *= -1
    rows.loc[1899:, "innovation"] += 10
    other, details = train_payoff(run, 1, cutoff)
    assert details == audit
    assert model.model_to_string() == other.model_to_string()
    q[51:] = 100
    sample.loc[1951:, "sigma"] = 0.1
    after = allocations(sample, q, other)
    assert set(after) == set(VARIANTS)
    for key in before:
        assert before[key][:51].tobytes() == after[key][:51].tobytes()
        assert ((after[key] >= 0) & (after[key] <= 1)).all()


def test_calibration_and_validation_hurdle():
    q = np.zeros((100, 3, 5))
    observed = np.ones((100, 3))
    assert np.all(corrections(q, observed) == 0.5)
    book = {k: dict(total_return=0.02, max_drawdown=0.1) for k in VARIANTS}
    assert choose([book, book])[0] == "ema"
    book["forecast"]["total_return"] += 0.005
    assert choose([book, book])[0] == "ema"
    book["combined"]["max_drawdown"] = 0.01
    assert choose([book, book])[0] == "combined"


def test_paired_intervals_keep_concurrent_assets_and_partial_blocks():
    a = np.ones((2, 354))
    b = a.copy()
    b[0] *= np.exp(0.001)
    exact = paired_growth(b, a)
    assert exact["log_difference"] == pytest.approx(0.177)
    assert exact["interval95"] == pytest.approx([0.177, 0.177])
    b[1] /= b[0]
    assert paired_growth(b, a)["interval95"] == pytest.approx([0, 0], abs=1e-12)
