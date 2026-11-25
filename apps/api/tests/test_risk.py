from types import SimpleNamespace

import numpy as np
import pytest
from pydantic import ValidationError

from insightaxis_api.ledger.risk import DAY_MS, RiskPolicy, assess_position, bootstrap_risk, period_losses
from insightaxis_api.store import Bars

NOW = 1_797_811_200_000
PLAN = {"verdict_id": "new", "venue": "binance", "symbol": "BTC/USDT", "entry": 100, "stop": 95}


class History:
    def __init__(self, stale=False):
        self.stale = stale

    async def get(self, venue, symbol, timeframe, *, limit):
        closes = 100 * np.cumprod(1 + np.resize(np.array([0.04, -0.03, 0.02]), limit))
        ts = NOW - DAY_MS * np.arange(limit, 0, -1)
        bars = Bars(ts, closes, closes, closes, closes, np.ones(limit))
        return SimpleNamespace(bars=bars, stale=self.stale, fetched_at=NOW)


def test_bootstrap_keeps_net_outcomes_and_has_a_fixed_seed():
    loss = bootstrap_risk([-5.0] * 30)
    assert loss == bootstrap_risk([-5.0] * 30)
    assert loss["drawdown_percentiles"]["95"] == pytest.approx(1 - 0.975**30)
    assert loss["risk_of_ruin"] == 1
    assert bootstrap_risk([1] * 29)["available"] is False


@pytest.mark.parametrize("bad", [0, 1.01, float("nan")])
def test_risk_limit_cannot_exceed_one_percent(bad):
    assert RiskPolicy().risk_pct == 0.5
    with pytest.raises(ValidationError):
        RiskPolicy(risk_pct=bad)


async def test_size_includes_cost_and_blocks_heat_and_correlation():
    policy = RiskPolicy()
    result = await assess_position(History(), PLAN, [], policy, NOW)
    assert result["available"]
    assert result["stop_risk"] == pytest.approx(0.005)
    assert result["gross_risk"] < result["stop_risk"]
    peer = dict(PLAN, verdict_id="peer", symbol="ETH/USDT", status="open", stop_risk=0.03)
    assert "heat" in (await assess_position(History(), PLAN, [peer], policy, NOW))["reason"]
    peer["stop_risk"] = 0.005
    assert "correlation" in (await assess_position(History(), PLAN, [peer], policy, NOW))["reason"]
    assert not (await assess_position(History(stale=True), PLAN, [], policy, NOW))["available"]


async def test_daily_loss_prevents_new_size():
    loss = dict(
        PLAN, status="resolved", timeframe="1h", exit_ts=NOW - 3_600_000, net_r=-5.0, gross_risk=0.005
    )
    assert period_losses([loss], NOW) == pytest.approx((0.025, 0.025))
    result = await assess_position(History(), PLAN, [loss], RiskPolicy(), NOW)
    assert "Daily loss" in result["reason"]
