"""Check funding ownership, independent cash accounting and train/test isolation."""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import os

from .ema_funded import (
    INITIAL,
    STEP,
    Market,
    account,
    cashflows,
    fit_month,
    legs,
    predictions,
    sizing,
    split,
)
from .funding import DIRECT, SYMBOLS
from .overlay import INPUTS, reversal_trades


def boundary_market():
    rows = pd.DataFrame(
        dict(
            i=np.arange(8),
            close_time=np.arange(8) * STEP,
            baseline=[1, 1, -1, -1, -1, 1, 1, 1],
            sigma=0.01,
            regime="trend",
        )
    )
    prices = np.full((8, 4), 100.0)
    # A positive rate at a flip, then a negative rate on a short, then a receipt on a long.
    events = pd.DataFrame(
        dict(
            slot=np.array([0, 2, 4, 6]) * STEP,
            rate=[0.01, 0.02, -0.03, -0.04],
            mark=[50.0, 125.0, 150.0, 75.0],
            direct=True,
        )
    )
    market = Market(rows, prices, events)
    return market, reversal_trades(prices, rows, np.ones(len(rows)))


def test_real_mark_notional_and_reversal_ownership():
    m, ts = boundary_market()
    assert len(ts) == 3
    before = [cashflows(m, t) for t in ts]
    assert [at.tolist() for at, _, _ in before] == [[2], [4], [6]]
    assert before[0][1][0] == pytest.approx(-2.5 / ts[0]["entry"])
    assert before[1][1][0] == pytest.approx(-4.5 / ts[1]["entry"])
    assert before[2][1][0] == pytest.approx(3 / ts[2]["entry"])
    after = [cashflows(m, t, "after") for t in ts]
    assert [at.tolist() for at, _, _ in after] == [[1], [3, 5], [7]]
    assert after[1][1][0] == pytest.approx(2.5 / ts[1]["entry"])
    m.events.loc[m.events.slot == 2 * STEP, "direct"] = False
    assert cashflows(m, ts[0])[2] == 1


def test_flat_veto_receives_no_funding_and_cannot_flip():
    m, ts = boundary_market()
    score, gross, ledger = account(m, 0, 7, ts, [0.5, 0.0, 1.0], details=True)
    assert len(ledger) == score["settlements"] == 2
    assert ledger[0]["funding"] == pytest.approx(-0.5 * INITIAL * 125 * 0.02 / ts[0]["entry"])
    assert ledger[1]["funding"] == pytest.approx(ledger[1]["units"] * 75 * 0.04)
    assert gross[4] == gross[5] == 1
    assert score["final_equity"] == pytest.approx(INITIAL + sum(x["pnl"] for x in ledger))
    disabled = account(m, 0, 7, ts, np.ones(3), "off")[0]
    assert disabled["funding_usdt"] == 0 and disabled["settlements"] == 0
    with pytest.raises(ValueError):
        account(m, 0, 7, ts, [1, -1, 1])
    p = np.array([0.25, 0.5, 0.8, 0.95])
    w = sizing(p, 0.8, 0.5, 1.0)
    np.testing.assert_allclose(w["both"], [1, 1, 0.4, 0])
    assert np.all(np.diff(w["both"]) <= 0)


@pytest.mark.skipif(os.getenv("INSIGHTAXIS_OFFLINE_REFIT") != "1", reason="optional historical refit")
def test_future_rates_prices_and_unresolved_legs_cannot_change_a_fit():
    month = pd.Timestamp("2024-07-01", tz="UTC").value // 1_000_000
    dates = np.arange(month - 2400 * STEP, month + 100 * STEP, STEP)
    rng = np.random.default_rng(20)
    frames, changed = [], []
    for symbol in SYMBOLS:
        prices = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, len(dates))))
        prices = np.repeat(prices[:, None], 4, axis=1)
        rows = pd.DataFrame(rng.normal(size=(len(dates), len(INPUTS))), columns=INPUTS)
        rows["i"], rows["close_time"] = np.arange(len(dates)), dates
        rows["eligible"], rows["regime"], rows["sigma"] = True, "trend", 0.01
        rows["baseline"] = np.where(rows.i % 18 < 9, 1, -1)
        rows["1w_trend"], rows["1d_trend"], rows["wave_dir"], rows["pattern_dir"] = 0, 1, 0, 0
        events = pd.DataFrame(dict(slot=dates[::2], mark=prices[::2, 0], rate=0.0001, direct=True))
        m = Market(rows, prices, events)
        frames.append(legs(m, symbol, dates[0], dates[-1], training=True)[0])
        m.events.loc[m.events.slot >= month, "rate"] = -0.2
        m.prices[dates >= month] *= 10
        changed.append(legs(m, symbol, dates[0], dates[-1], training=True)[0])
    first, second = pd.concat(frames, ignore_index=True), pd.concat(changed, ignore_index=True)
    assert not first.net.equals(second.net)
    a, b, c = split(first, month)
    assert a.end.max() + STEP < b.decision.min() and b.end.max() + STEP < c.decision.min()
    assert c.end.max() + STEP < month
    left, right = fit_month(first, month), fit_month(second, month)
    assert left[1] == right[1]
    assert left[0].model_to_string() == right[0].model_to_string()
    inputs = first[first.decision >= month]
    unchanged = predictions(inputs, {"2024-07": left})
    altered = predictions(second.loc[inputs.index], {"2024-07": right})
    assert unchanged.to_numpy().tobytes() == altered.to_numpy().tobytes()


def test_committed_ledger_reconciles_and_contains_no_forward_decisions():
    folder = Path(__file__).parent
    result = json.loads((folder / "ema-results.json").read_text(encoding="utf8"))
    ledger = pd.read_csv(folder / "ema-legs.csv")
    previous = json.loads((folder / "study-results.json").read_text(encoding="utf8"))
    for mode, fits in result["models"].items():
        for fit in fits:
            assert all(
                x + STEP < y for x, y in zip(fit["ends"], [*fit["starts"][1:], fit["month"]], strict=True)
            )
            if mode == "direct_only":
                assert fit["starts"][0] >= DIRECT
    for (window, asset), rows in ledger.groupby(["window", "asset"]):
        scores = result["windows"][window]["assets"][asset]["scores"]
        assert rows.side.isin([-1, 1]).all()
        assert (rows.entry_open == rows.decision).all()
        assert (rows.exit > rows.entry_open).all()
        assert (rows.weight.between(0, 1)).all()
        assert ((rows.p_loss > rows.threshold) == (rows.weight == 0)).all()
        assert np.all(rows.side.to_numpy()[1:] * rows.side.to_numpy()[:-1] == -1)
        for prefix, arm in [("ema", "ema"), ("ml", "both")]:
            actual = scores[arm]
            units = rows[prefix + "_units"]
            pnl = (
                rows.side * units * (rows.exit_fill - rows.entry_fill)
                - rows[prefix + "_fees"]
                + rows[prefix + "_funding"]
            )
            np.testing.assert_allclose(pnl, rows[prefix + "_pnl"], atol=1e-8)
            assert INITIAL + pnl.sum() == pytest.approx(actual["final_equity"])
            assert rows[prefix + "_funding"].sum() == pytest.approx(actual["funding_usdt"])
            assert rows[prefix + "_events"].sum() == actual["settlements"]
            if window in ("primary", "direct_only"):
                assert actual["reconstructed"] == 0
        if window.startswith("prior_"):
            old = previous["folds"][int(window[-1]) - 1]["legacy"]["assets"][asset]["scores"]["ema"]
            assert scores["ema_off"]["total_return"] == pytest.approx(old["total_return"], abs=1e-10)
            assert scores["ema"]["trades"] == old["trades"]
