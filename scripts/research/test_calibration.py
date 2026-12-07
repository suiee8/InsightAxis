import numpy as np
from calibration import DAY, Plan, labels_before, resolve, simulate


def series():
    return np.array(
        [
            [0, 100, 105, 99, 104, 100],
            [DAY, 105, 109, 103, 108, 100],
            [2 * DAY, 109, 113, 108, 112, 100],
            [3 * DAY, 112, 117, 111, 117, 100],
        ],
        dtype=float,
    )


def test_training_excludes_an_outcome_at_the_evaluation_boundary():
    rows = series()
    plan = Plan(1, 75, 0.02, 90, 112, None)
    assert resolve(rows, plan, 4).last == 2
    assert labels_before(rows, {1: plan}, 3) == []
    assert labels_before(rows, {1: plan}, 4) == [(plan, True)]


def test_buy_uses_next_open_and_charges_cost_at_both_fills():
    rows = series()
    plan = Plan(1, 75, 0.02, 90, 112, None)
    rate = 0.0012
    returns, count = simulate(rows, {1: plan}, 1, 4, rate)
    size = 0.0025 / (105 * (1 + rate) - 90 * (1 - rate))
    expected = 1 + size * (112 * (1 - rate) - 105 * (1 + rate))
    assert count == 1
    assert np.isclose(np.prod(1 + returns), expected)
