import numpy as np

from insightaxis_api.ledger.temporal_risk import paired_risk, samples, temporal_risk


def test_time_blocks_use_shared_dates_and_mask_small_scopes():
    returns = np.linspace(-0.001, 0.002, 42)
    assert temporal_risk(returns, percentage=True, n=29) == {"n": 29, "calendar_days": 42}
    estimate = temporal_risk(returns, percentage=True, n=30)
    assert estimate["drawdown"] > 0
    assert estimate["annualized_vol_95"][0] > 0
    assert estimate["sharpe_95"][0] < estimate["sharpe"] < estimate["sharpe_95"][1]
    paired = paired_risk(returns, returns, engine_trades=30)
    assert paired == {"delta_sharpe_95": [0.0, 0.0], "delta_bps_per_day_95": [0.0, 0.0]}
    assert np.all(np.diff(samples(42)[:, :7], axis=1) % 42 == 1)
