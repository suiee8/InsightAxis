from datetime import date

import numpy as np
import pytest
from expanded_audit import verify
from expanded_controls import passive, rebalance, shifted_year
from expanded_execution import (
    AMBIGUOUS,
    CARRY,
    COST,
    DRAG,
    END_TIME,
    ENTRY,
    ENTRY_TIME,
    EXIT,
    GROSS,
    HIT,
    INVALID,
    NET,
    REASON,
    STOPPED,
    STRESS,
    UNCERTAIN,
    fills,
)
from expanded_history import MINUTE, location, quotes, validate
from expanded_inputs import features
from expanded_models import calibrate, folds, learnable
from expanded_paths import verify_path
from expanded_replay import aggregate
from expanded_scores import account, execute, screen, summary
from quant_archive import DAY, epoch


def candles(n):
    t = MINUTE * np.arange(n)
    p = 100 + np.sin(t / 500000) + np.arange(n) / 500
    return np.column_stack((t, p, p + 0.3, p - 0.3, p + 0.02, p, p / 2))


@pytest.mark.parametrize(
    "source,symbol",
    [("binance", "BTCUSDT"), ("oanda", "XAGUSD"), ("dukascopy", "XAUUSD")],
)
def test_mandatory_bounds_before_open(source, symbol):
    for day in [date(2025, 3, 1), date(2026, 10, 1), date(2026, 11, 1)]:
        with pytest.raises(ValueError):
            location(source, symbol, day)
    with pytest.raises(ValueError):
        location(source, "not-a-market", date(2018, 1, 1))


def test_preserve_quote_sides_no_gap_invention():
    t = epoch(date(2020, 1, 1))
    bars = quotes(
        t + np.array([1, 20, 200, 130000]),
        np.array([900, 940, 920, 950]),
        np.array([1000, 1000, 1020, 1030]),
    )
    assert bars.shape == (2, 13)
    assert bars[0, 1:5] == pytest.approx([0.95, 0.97, 0.95, 0.97])
    assert bars[0, 5:9] == pytest.approx([0.9, 0.94, 0.9, 0.92])
    assert bars[0, 9:13] == pytest.approx([1, 1.02, 1, 1.02])
    validate(bars, "dukascopy", date(2020, 1, 1), date(2020, 2, 1))
    with pytest.raises(ValueError):
        quotes(np.array([1]), np.array([99]), np.array([98]))
    raw = np.delete(candles(60), 1, axis=0)
    assert len(aggregate(raw, 900000, complete=True)) == 3
    assert len(aggregate(raw, 900000, complete=False)) == 4


def test_decision_is_prefix_invariant_and_gap_resets_lookback():
    data = candles(400)
    a = features(data[:200], MINUTE, False)
    data[200:, 1:5] *= 3
    b = features(data, MINUTE, False)
    for left, right in zip(a, b, strict=True):
        np.testing.assert_allclose(left, right[:200], equal_nan=True)
    clean, *_ = features(np.delete(data, 200, axis=0), MINUTE, False)
    assert clean[199] and not clean[200:296].any() and clean[296]


def fill_case(a, side=1, plan=None, events=(), checked=False):
    return fills(
        a,
        np.array([0]),
        np.array([9 * MINUTE]),
        np.array([1.0]),
        side,
        np.array(events, dtype=float).reshape(-1, 3),
        np.array([plan], dtype=float) if plan else np.empty((0, 5)),
        checked,
        0.0,
        MINUTE,
        5 * MINUTE,
    )[0]


def test_long_short_pay_actual_quote_spread_and_costs():
    a = candles(12)
    a[:, 1:5] = 100
    quotes = np.column_stack([a[:, :5], a[:, 1:5] - 0.1, a[:, 1:5] + 0.1])
    for side in (1, -1):
        f = fill_case(quotes, side=side)
        assert f[ENTRY_TIME] == MINUTE and f[END_TIME] == 9 * MINUTE
        assert f[ENTRY] == 100 + side * 0.1 and f[EXIT] == 100 - side * 0.1
        assert f[GROSS] < 0
        assert f[DRAG] / abs(f[GROSS]) == pytest.approx(COST * 200 / 0.2)
        assert f[STRESS] == pytest.approx(f[NET] - f[DRAG])


def test_barriers_stop_first_gaps_uncertain_funding_and_entry_guard():
    a = candles(12)
    a[:, 1:5] = 100
    a[2, 1:5] = [97.0, 103.0, 96.0, 100.0]
    plan = [100, 99, 102, None, 1]
    f = fill_case(
        a,
        plan=plan,
        events=[
            (MINUTE, 0.1, 100),
            (2 * MINUTE, 0.01, 100),
            (2 * MINUTE + 1, -0.1, 100),
        ],
    )
    assert f[REASON] == STOPPED and f[AMBIGUOUS] and f[UNCERTAIN]
    assert f[EXIT] == 97 and f[CARRY] < 0
    assert f[NET] == pytest.approx(f[GROSS] - f[DRAG] + f[CARRY])
    assert fill_case(a, plan=plan, checked=True)[ENTRY_TIME] > 0
    a[1, 1:5] = 101.9
    assert fill_case(a, plan=plan, checked=True)[ENTRY_TIME] == 0
    assert fill_case(a, plan=plan)[ENTRY_TIME] > 0
    a[:, 1:5] = 100
    a[1, 4] = 99.4
    a[4, 4] = 99.4
    invalid = fill_case(a, plan=[100, 99, 102, 99.5, 1])
    assert invalid[REASON] == INVALID and invalid[END_TIME] == 5 * MINUTE
    a[2, 2] = 103
    assert fill_case(a, plan=plan)[REASON] == HIT


def test_split_requires_full_horizon_and_positive_calibration():
    d = {"t": np.arange(1000) * DAY}
    d["mature"] = d["t"] + 3 * DAY
    tr, cal = folds(d, 980 * DAY)
    assert d["mature"][tr].max() < d["t"][cal].min() - DAY
    assert d["mature"][cal].max() < 979 * DAY
    x = np.arange(50.0)
    scores, proof = calibrate(x, -x, (x < 25).astype(float), x)
    assert not proof["valid"] and not scores[:, 2].any()


def test_no_overlapping_fills_and_ambiguous_not_used_for_training():
    g = {
        "t": MINUTE * np.arange(5),
        "x": np.zeros((5, 14)),
        "active": np.ones(5, dtype=bool),
        "ready": np.repeat(MINUTE * 20, 5),
        "long": np.zeros((5, 15)),
    }
    g["long"][:, ENTRY_TIME] = g["t"] + MINUTE
    g["long"][:, END_TIME] = g["t"] + 3 * MINUTE
    g["long"][:, NET] = 0.01
    g["long"][0, AMBIGUOUS] = 1
    assert len(learnable(g, "long")["t"]) == 4
    trades = execute(g, "trend", np.ones(5), None, account())
    assert [r["decision"] for r in trades] == [0, 3 * MINUTE]
    assert summary(trades)["net_pct"] == pytest.approx(2.01)
    assert summary([])["net_win_pct"] is None


def test_timing_control_keeps_one_position_and_the_zero_shift_replays():
    t = np.arange(5) * MINUTE
    signals = np.array([True, True, False, False, True])
    a = np.zeros((5, 15))
    a[:, ENTRY_TIME] = t + MINUTE
    a[:, END_TIME] = t + 3 * MINUTE
    a[:, NET] = np.array([0.01, 0.02, 0.03, 0.04, 0.05])
    a[:, STRESS] = a[:, NET] - 0.005
    state = np.array([[0.0, 1.0, 1.0, 0.0], [0.0, 1.0, 1.0, 0.0]])
    shifted_year(t, signals, a, np.array([0, 1]), state)
    assert state[0] == pytest.approx([7 * MINUTE, 1.01 * 1.05, 1.005 * 1.045, 2])
    assert state[1] == pytest.approx([3 * MINUTE, 1.01, 1.005, 1])
    p = np.array([100.0, 101.0, 97.0, 103.0])
    np.testing.assert_allclose(rebalance(p, 1), passive(p))
    np.testing.assert_allclose(rebalance(p, 0), 1)


def test_cashflow_audit_detects_cost_drift_and_future_or_duplicate_positions():
    a = candles(12)
    a[:, 1:5] = 100
    f = fill_case(a, plan=[100, 99, 102, None, 1])
    group = {"t": np.array([0]), "x": np.zeros((1, 13)), "long": f[None, :]}
    trade = execute(group, "breakout", np.ones(1), None, account())[0]
    params = {
        "earliest": 0,
        "until": 10 * MINUTE,
        "events": [],
        "spot": True,
        "day_only": False,
    }
    _, net, stress = verify([trade], **params)
    assert net < 0 and stress == pytest.approx(net * 2)
    for bad in [
        [trade | {"friction": 0}],
        [trade | {"start": 0}],
        [trade | {"end": 11 * MINUTE}],
        [trade | {"sign": -1}],
        [trade, trade],
    ]:
        with pytest.raises(ValueError):
            verify(bad, **params)
    verify_path(trade, a, a[:, 0], MINUTE, 9 * MINUTE, MINUTE)
    # Same entry and final quote, with an intervening stop that the record missed.
    a[2, 3] = 98.8
    with pytest.raises(ValueError, match="Exit order"):
        verify_path(trade, a, a[:, 0], MINUTE, 9 * MINUTE, MINUTE)


def test_loss_memory_waits_for_full_windows_and_keeps_collecting_while_blocked():
    t = np.arange(22) * 3 * MINUTE
    outcomes = np.zeros((len(t), 15))
    outcomes[:, ENTRY_TIME] = t + MINUTE
    outcomes[:, END_TIME] = t + 2 * MINUTE
    outcomes[:, NET] = -0.001
    group = {
        "t": t,
        "x": np.zeros((len(t), 13)),
        "ready": t + 6 * MINUTE,
        "long": outcomes,
    }
    history = account()
    rows = execute(group, "memory", np.ones(len(t)), None, history)
    assert len(rows) == 20
    assert history["pending"][0][0] == t[20] + 6 * MINUTE
    outcomes[0, AMBIGUOUS] = 1
    assert len(execute(group, "memory", np.ones(len(t)), None, account())) == 22


def test_full_year_gains_cannot_substitute_for_recent_stress_and_trade_count():
    row = {
        "net": 0.001,
        "stress": 0.0005,
        "price_return": 0.0015,
        "friction": 0.0005,
        "funding": 0,
        "probability": None,
        "start": MINUTE,
        "end": 2 * MINUTE,
        "gap": 0,
        "ambiguous": 0,
        "uncertain": 0,
    }
    logs = {year: {"breakout": [row] * 25} for year in range(2020, 2026)}
    for recent, allowed in [
        ([], False),
        ([row] * 29, False),
        ([row | {"stress": -0.001}] * 31, False),
        ([row | {"gap": 1}] * 31, False),
        ([row] * 30, True),
    ]:
        logs[2026] = {"engine": [], "breakout": recent}
        case = next(screen(logs))
        assert case["consistent_history"] and case["passed_screen"] == allowed
    logs[2022]["breakout"] = []
    assert not next(screen(logs))["consistent_history"]
