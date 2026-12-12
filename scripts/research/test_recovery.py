from datetime import date

import numpy as np
import pytest
from phase23_audit import trailing
from publish_recovery import adjust
from recover_diagnostics import DAY, END, eligible, fit_week


def test_contiguous_only():
    months = [
        {"start": "2024-12-01", "end": "2025-01-01", "accepted": ["5m", "1h"]},
        {"start": "2025-01-01", "end": "2025-02-01", "accepted": ["5m"]},
        {"start": "2025-02-01", "end": "2025-03-01", "accepted": ["5m", "1h"]},
    ]
    assert trailing(months, date(2025, 3, 1), "5m") == 90
    assert trailing(months, date(2025, 3, 1), "1h") == 28
    with pytest.raises(ValueError):
        trailing(
            [{"start": "2025-02-01", "end": "2026-11-02", "accepted": ["5m"]}],
            date(2026, 11, 2),
            "5m",
        )


def test_fixed_scope():
    s = {
        "symbol": "BTC/USDT:USDT",
        "era": "early",
        "timeframe": "5m",
        "stream": "replay",
        "horizon": 1,
        "model": "Kalman",
        "width": 120,
        "validation_end": END,
        "boundaries": [END - i * 120 * DAY for i in (3, 2, 1, 0)],
    }
    result = {"reason": "Kalman nonconvergence"}
    assert eligible(s, result)
    for change in [
        {"era": "recent"},
        {"timeframe": "1d"},
        {"symbol": "BTC/USDT"},
        {"validation_end": END + DAY},
        {"model": "HAR"},
        {"stream": "live"},
    ]:
        assert not eligible(s | change, result)
    assert not eligible(s, result | {"tests": {"x": 1}})


@pytest.mark.parametrize("name", ["Kalman", "ARIMA"])
def test_strictly_prequential(name):
    rng = np.random.default_rng(456)
    x = rng.normal(size=4000)
    if name == "Kalman":
        x = np.cumsum(x + np.cumsum(x * 0.01)) + rng.normal(size=len(x))
    original, _, meta = fit_week(name, x, 3021, 3999)
    x[3200:] += 10
    changed, _, other = fit_week(name, x, 3021, 3999)
    assert meta["scale"] == other["scale"] == x[:1000].std()
    np.testing.assert_allclose(original[:180], changed[:180], atol=1e-12, rtol=0)
    assert not np.allclose(original[180:], changed[180:])


def test_missing_tests_stay_in_family():
    specs = {"a": {"model": "VAR", "validation_end": END}, "b": {"model": "Kalman"}}
    test = {"p": 0.001, "base": 1, "improvement": 0.9, "folds": [1, 1, 1]}
    results = {
        "a": {"reason": "gap"},
        "b": {
            "tests": {"EMA": dict(test), "HMA": dict(test)},
            "threshold": {"EMA": 0.0396, "HMA": 0.0396},
            "guard": True,
        },
    }
    assert adjust(specs, results) == 110
    assert results["b"]["tests"]["EMA"]["adjusted"] == pytest.approx(0.11)
    assert (
        results["b"]["reason"] == "forecast gate failed" and not results["b"]["valid"]
    )
