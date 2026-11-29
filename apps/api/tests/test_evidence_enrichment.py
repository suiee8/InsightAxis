from insightaxis_api.feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from insightaxis_api.ledger.enrichment import DAY, btc_history, btc_regime, key_level_rate, market_snapshot
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe


def test_btc_regime_uses_only_continuous_closed_daily_candles():
    opening = HOLDOUT_END_MS
    rows = [[opening + i * DAY, 100, 150, 90, 100 + i / 2, 10] for i in range(61)]
    rows.append([opening + 61 * DAY, 130, 130, 10, 10, 10])
    bars = Bars.from_rows(rows)
    assert btc_regime(bars, opening + 60 * DAY) == "unknown"
    assert btc_regime(bars, opening + 61 * DAY) == "bull"
    assert btc_regime(bars, opening + 62 * DAY) == "bear"
    assert btc_regime(Bars.from_rows(rows[:10] + rows[11:]), opening + 61 * DAY) == "unknown"


def test_descriptive_caches_do_not_cross_holdout(store):
    sample = [
        [PRE_HOLDOUT_END_MS - DAY * 2, 100, 130, 80, 110, 10],
        [PRE_HOLDOUT_END_MS, 100, 130, 80, 999, 10],
        [HOLDOUT_END_MS, 100, 130, 80, 120, 10],
    ]
    store.upsert("binance", "BTC/USDT", "1d", Bars.from_rows(sample))
    historic = btc_history(store, PRE_HOLDOUT_END_MS - DAY, HOLDOUT_END_MS + 3 * DAY, pre_holdout=True)
    assert historic.c.tolist() == [110]
    live = btc_history(store, PRE_HOLDOUT_END_MS - DAY, HOLDOUT_END_MS + 3 * DAY, pre_holdout=False)
    assert live.c.tolist() == [120]
    snapshot = market_snapshot(store, "binance", "BTC/USDT", Timeframe.D1, HOLDOUT_END_MS + 3 * DAY)
    assert snapshot is not None and snapshot.close == 120 and snapshot.change_fraction is None


def test_key_level_rate_reports_eligible_plans_and_uncertainty():
    rows = [{"target1": 110, "outcome": "tp"}] * 20
    rows += [{"target1": 110, "outcome": "sl"}] * 10
    rows += [{"outcome": "tp"}]
    result = key_level_rate(rows, "target1", "tp")
    assert result.eligible == 30 and result.hits == 20
    assert result.rate_95 is not None
    assert result.rate is not None and result.rate_95[0] < result.rate < result.rate_95[1]
