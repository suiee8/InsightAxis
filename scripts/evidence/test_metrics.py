import numpy as np
import pytest
from metrics import Trade, cscv, deflated_probability, paired_daily_interval, summarize


def test_dsr_high_precision_reference():
    # Eqs. (4)/(5) computed independently with mpmath at 45 digits
    # (Gaussian quantiles via erfinv and the CDF via erf).
    assert deflated_probability(0.15, 252, -0.4, 4.2, 0.0009, 21) == pytest.approx(
        0.9205782957299331, abs=1e-12
    )
    assert deflated_probability(0, 252, 0, 3, 0, 1) == 0.5


def test_cscv_rank_reference():
    # A beats B on block 1, B beats A on block 2. Each fitted winner ranks last on the complement.
    a = np.array([[0.02, -0.001], [0.01, 0.001]])
    b = a[:, ::-1]
    assert cscv([a, b]) == {
        "pbo": 1,
        "splits": 2,
        "undefined_splits": 0,
        "configurations": 2,
    }
    # A wins both splits when the second block repeats the first.
    assert cscv([a, a])["pbo"] == 0
    assert cscv([np.zeros((2, 2)), a])["undefined_splits"] == 2


def test_bootstrap_groups_days_and_suppresses_unavailable_estimates():
    trades = [Trade("BTC", 4, 1, 2, "target"), Trade("ETH", 4, -1, -1, "stop")]
    report = summarize(trades, np.array([0.01, -0.015]), 4, 6)
    assert report["mean_r"] == 0
    assert report["trade_days"] == 1
    assert report["mean_r_95"] is None
    assert report["mde_r_80pct"] is None
    across_days = trades + [Trade("BTC", 15, 2, 2, "target")]
    interval = summarize(across_days, np.full(20, 0.01), 4, 24)
    assert interval["mean_r_95"] == pytest.approx([0, 2])
    assert interval["mde_r_80pct"] > 0
    assert report["profit_factor"] == 2
    assert paired_daily_interval(np.full(16, 0.01), np.zeros(16)) == pytest.approx(
        [0.01, 0.01]
    )
    assert summarize(trades[:1], np.zeros(2), 4, 6)["mean_r_95"] is None
