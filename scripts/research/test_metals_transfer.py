from datetime import date

import numpy as np
import pytest
from dukascopy_history import STEP, compact, months, read
from matched_history import compare
from metals_transfer import DAY, evaluate, metrics, windows


def test_scope_stops_before_sealed_month():
    ranges = list(months())
    assert len(ranges) == 110
    assert ranges[-1][1] == date(2025, 3, 1)
    with pytest.raises(ValueError, match="Ineligible"):
        read("XAGUSD", date(2025, 3, 1))


def test_last_quote_is_midpoint_and_no_padding():
    t = np.array([0, 1, STEP * 2])
    ts, close = compact(
        t, np.array([100, 200, 300]), np.array([110, 210, 310]), 0, STEP * 3
    )
    assert ts.tolist() == [0, STEP * 2]
    assert close.tolist() == [0.205, 0.305]
    with pytest.raises(ValueError):
        compact(t, np.ones(3), np.zeros(3), 0, STEP * 3)


def test_gap_resets_all_lags():
    ts = np.r_[np.arange(7), np.arange(8, 15)] * STEP
    target, rows = windows(ts, np.r_[np.ones(7), np.full(7, 10)])
    assert target.tolist() == [6 * STEP, 14 * STEP]
    assert not rows.any()


def test_matches_baseline_and_does_not_fit_future_labels():
    rng = np.random.default_rng(101)
    price = np.exp(rng.normal(0, 0.001, 45 * DAY).cumsum())
    _, rows = windows(np.arange(len(price)) * STEP, price)
    history = rng.normal(0, 0.1, (3000, 6))
    report, predictions = evaluate(rows, history)
    assert report["folds"][-1]["binance"]["mae_bp"] == pytest.approx(
        compare(price)["mae_bp"]["extended"]
    )
    changed = rows.copy()
    changed[-1, -1] += 1
    _, test = evaluate(changed, history)
    assert np.array_equal(predictions[:, 1:], test[:, 1:])
    assert report["bars"] == 21 * DAY


def test_flat_targets_only_count_toward_error():
    result = metrics(np.array([0, -1, 1]), np.array([1, 0, 1]))
    assert result["direction_pct"] == 50
    assert result["mae_bp"] == pytest.approx(200 / 3)
