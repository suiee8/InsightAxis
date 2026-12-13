import json

import pytest

from insightaxis_api.ledger import replay_support
from insightaxis_api.ledger.perp_models import CONTRACTS
from insightaxis_api.timeframes import Timeframe


def test_all_replays_are_scoped_and_not_pooled():
    ids = set()
    for symbol in CONTRACTS:
        for tf in Timeframe:
            status = replay_support.status(symbol, tf.value)
            assert status["report"] == replay_support.REPORT
            assert status["replays"]
            assert not status["barriers"]
            assert all(not m["valid"] for m in status["models"])
            for trial in status["replays"]:
                assert trial["trial"] not in ids
                assert sum(trial["folds"]) == trial["pairs"]
                assert trial["blockers"] and trial["guarded"] == 0
                ids.add(trial["trial"])
    assert len(ids) == 62


def test_corrupt_or_missing_report_is_unavailable(tmp_path, monkeypatch):
    path = tmp_path / "support.json"
    monkeypatch.setattr(replay_support, "PATH", path)
    for payload in [None, b"{", json.dumps({"BTCUSDT/1m": [{"pairs": 10000}]}).encode()]:
        if payload:
            path.write_bytes(payload)
        status = replay_support.status("BTC/USDT:USDT", "1m")
        assert not status["report"] and not status["replays"]
        assert all(m["status"] == "unavailable" for m in status["models"])


@pytest.mark.parametrize(
    "key,value",
    [
        ("bars", 1050),
        ("folds", [45, 29, 46]),
        ("days", 29),
        ("fills", [29, 50]),
        ("guarded", 29),
        ("funded", 79),
    ],
)
def test_exact_replay_support_thresholds(key, value):
    row = {
        "bars": 1051,
        "folds": [30] * 3,
        "days": 30,
        "pairs": 90,
        "fills": [30, 30],
        "guarded": 30,
        "funded": 80,
        "active": 100,
    }
    assert not replay_support.blockers(row)
    assert replay_support.blockers(row | {key: value})


@pytest.mark.parametrize("tf", list(Timeframe))
def test_context_anchored_at_primary_close(tf):
    from insightaxis_api.ledger.perp_models import EARLIEST
    from insightaxis_api.ledger.quant_routes import _decision_window

    midnight = EARLIEST + 42 * Timeframe.D1.ms
    now = midnight + 14 * Timeframe.H1.ms + 2149
    settle = 1000
    close = (now - settle) // tf.ms * tf.ms
    start, end, limit = _decision_window(Timeframe.M5, tf, now, settle)
    assert end + Timeframe.M5.ms <= close < end + 2 * Timeframe.M5.ms
    assert start <= midnight - 3 * Timeframe.D1.ms - Timeframe.M5.ms
    assert limit >= 865
    assert _decision_window(tf, tf, now, settle)[1] == close - tf.ms
    if tf == Timeframe.D1:
        assert end == midnight - Timeframe.M5.ms
        assert _decision_window(Timeframe.M5, tf, now - 3000, settle) == (start, end, limit)
