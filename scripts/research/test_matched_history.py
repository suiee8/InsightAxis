from datetime import date

import matched_history as history
import numpy as np
import pytest


def test_open_discrepancy_is_reported_but_close_discrepancy_blocks():
    minutes = [(i * 60000, 2, 3, 1, 2, 1, 0.5) for i in range(15)]
    native = [(0, 2.01, 3, 1, 2, 15, 7.5)]
    assert history.reconcile(minutes, native, 0, history.STEP) == [[0, 2, 2.01]]
    with pytest.raises(ValueError, match="Conflicting"):
        history.reconcile(minutes, [(0, 2, 3, 1, 2.1, 15, 7.5)], 0, history.STEP)
    with pytest.raises(ValueError, match="Incomplete"):
        history.reconcile(minutes[1:], native, 0, history.STEP)


def test_matched_training_and_test_windows():
    result = history.compare(np.ones(45 * 96))
    assert result["training_rows"] == [26 * 96 - 6, 31 * 96 - 6]
    assert result["test_rows"] == 672
    assert set(result["mae_bp"].values()) == {0}


@pytest.mark.parametrize("until", [date(2026, 10, 31), date.max])
def test_ineligible_cutoffs_fail_before_reading(until):
    with pytest.raises(ValueError, match="eligible"):
        history.audit(until)
