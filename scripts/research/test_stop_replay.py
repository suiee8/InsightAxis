from datetime import timedelta

import numpy as np
import pytest
from safe_context import DENY, EARLY, MS, STEP, STOP, funding, guard, valid_day
from stop_replay import SCOPE, sigma, summarize, volatility_plan


def test_exact_scope():
    guard(EARLY, DENY[0])
    guard(DENY[1], STOP)
    assert 191 + len(set(SCOPE)) <= 200
    with pytest.raises(ValueError):
        guard(EARLY, DENY[0] + timedelta(days=1))
    with pytest.raises(ValueError):
        guard(DENY[1] - timedelta(days=1), STOP)
    with pytest.raises(ValueError):
        guard(EARLY, STOP)


def test_no_reordering_or_interpolation():
    values = [(t * STEP, 100.0) for t in range(288)]
    assert valid_day(values, 0)
    assert not valid_day(values[:-1], 0)
    assert not valid_day(values[::-1], 0)
    assert not valid_day(values[:-1] + [values[-2]], 0)
    assert not valid_day(values[:-1] + [(287 * STEP, np.nan)], 0)


def test_native_rate_and_boundary_checks():
    events = [
        {"symbol": "BTCUSDT", "fundingTime": t, "fundingRate": 0.002, "markPrice": 100}
        for t in range(0, MS, MS // 3)
    ]
    native = [(x["fundingTime"], x["fundingRate"]) for x in events]
    assert len(funding(events, "BTCUSDT", 0, MS, native)) == 3
    assert not funding(events, "ETHUSDT", 0, MS, native)
    assert not funding(events[1:], "BTCUSDT", 0, MS, None)
    assert not funding(events, "BTCUSDT", 0, MS, native[:-1] + [(2 * MS // 3, 0.001)])


def test_past_only_volatility():
    fine = np.ones((900, 7))
    fine[:, 0] = np.arange(900) * STEP - STEP
    fine[:, 4] = np.exp(np.arange(900) * 0.0001)
    expected = 288 * 0.0001**2
    assert sigma(fine, 3 * MS) == pytest.approx(expected)
    fine[865:, 4] = 1e10
    assert sigma(fine, 3 * MS + STEP) == pytest.approx(expected)
    assert sigma(np.delete(fine, 100, axis=0), 3 * MS) is None
    assert sigma(fine, 2 * MS) is None


@pytest.mark.parametrize("side,sign", [("long", 1), ("short", -1)])
def test_stop_is_outward_and_preserves_target(side, sign):
    plan = {"entry": 100, "side": side, "target1": 100 + sign * 4}
    out = volatility_plan(plan, 1, 0.0201, 0.1)
    assert sign * (100 - out["stop"]) == pytest.approx(2.1)
    assert out["target1"] == plan["target1"]
    assert out["constrained"]
    assert volatility_plan(plan, 1, 0.05, 0.1) is None
    assert volatility_plan(plan, 0.2, 0.02, 0.1) is None
    assert volatility_plan(plan, 1, None, 0.1) is None
    assert volatility_plan(None, 1, 0.01, 0.1) is None


def test_paired_skips_and_unknown_funding():
    cash = {"net_r": 0.0, "stress_r": 0.0, "acted": False}
    win = {"net_r": 1.0, "stress_r": 0.9, "acted": True}
    pairs = [
        (cash, cash),
        (cash, win),
        (win, dict(win, net_r=None)),
        (dict(win, ambiguous=True), win),
    ]
    rows = [{"decision_at": i * MS, "arms": p} for i, p in enumerate(pairs)]
    result = summarize(rows, 1, 0)
    assert (result["active"], result["covered"], result["n"]) == (3, 2, 2)
    assert result["acted"] == [0, 1]
    assert result["net_r"]["delta"] == 0.5
    assert result["stress_r"]["delta"] == 0.45
