import numpy as np
import pytest
from metals_boosting import COUNT, GROUPS, WEEK, folds, matrix, score


def test_calendar_splits():
    n = 46 * 96 - 6
    tests = []
    for train, test in folds(n):
        assert train.start == 0 and train.stop + WEEK == test.start
        tests.extend(range(test.start, test.stop))
    assert tests == list(range(n - COUNT, n))


def test_one_target_and_no_duplicated_lags():
    base = np.arange(12).reshape(2, 6)
    blocks = {"baseline": base}
    for i, key in enumerate(GROUPS):
        blocks[key] = np.column_stack([base[:, :5], np.full(2, i), base[:, -1]])
    result = matrix(blocks)
    assert result.shape == (2, 11)
    assert result[0].tolist() == [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 5]
    blocks["relative"][1, -1] = 0
    with pytest.raises(ValueError, match="Mismatched"):
        matrix(blocks)


def test_retention_requires_later_improvement():
    y = np.ones(COUNT)
    forecasts = {"baseline": -y, "xgboost": y.copy(), "lightgbm": -y}
    assert score(y, forecasts)["retained"] == "xgboost"
    forecasts["xgboost"][2 * WEEK :] = -1
    report = score(y, forecasts)
    assert report["selected"] == "xgboost"
    assert report["retained"] is None
