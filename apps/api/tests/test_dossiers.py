from __future__ import annotations

import sqlite3

import pytest

from insightaxis_api.ai.store import AiStore
from insightaxis_api.ledger.dossier_schema import TABLES, UP, downgrade
from insightaxis_api.ledger.dossiers import dossier, outcome, post_mortem
from insightaxis_api.ledger.learning_weekly import last_week_end, weekly_learning_report
from insightaxis_api.ledger.resolve import Resolution
from insightaxis_api.ledger.service import LedgerService
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.store import Bars

INTERVAL = 60_000


def test_saved_decision_is_recovered_after_restart_and_remains_immutable(tmp_path):
    ai_path = tmp_path / "ai.sqlite"
    ai = AiStore(ai_path)
    verdict = {
        "id": "analysis-123", "createdAt": INTERVAL, "symbol": "BTC/USDT", "venue": "binance",
        "timeframe": "1m", "bias": "neutral", "source": "engine", "packetHash": "test",
        "captureStream": "paper",
    }
    ai.save_verdict(verdict, queue_projection=True)
    ai.close()
    ai = AiStore(ai_path)
    store = LedgerStore(":memory:")
    ledger = LedgerService(store, ai, lambda: None)
    ledger.project_pending_verdicts()
    first = store.learning_record(verdict["id"])
    ledger.add_verdict(verdict | {"captureStream": "live", "packetHash": "different"})
    assert store.learning_record(verdict["id"]) == first
    assert first["dossier"]["stream"] == "paper"
    assert ai.pending_ledger_verdicts() == []
    store.close()
    ai.close()


def test_later_target_requires_complete_window_and_classifies_thin_stop():
    row = {"side": "long", "entry": 100.0, "stop": 99.0, "target1": 103.0, "created_at": INTERVAL,
           "timeframe": "1m", "horizon_bars": 3}
    verdict = {"timeframes": [{"timeframe": "1d", "bias": "long"}], "analysisSnapshot": {
        "packet": {"facts": [{"id": "atr.14", "value": 1.0}]}, "inputs": [{}],
        "lastClosedPrice": 100.0, "regime": "long",
    }}
    receipt = dossier(verdict, "live", row)
    first = [(INTERVAL, 100.0, 100.0, 99.0, 99.5, 1)]
    path = [*first, (2 * INTERVAL, 100.0, 103.0, 100.0, 101.0, 1),
            (3 * INTERVAL, 101.0, 102.0, 101.0, 102.0, 1)]
    actual = Resolution("sl", 99.0, INTERVAL, -1.0, bars_seen=1)
    observed = outcome(row, Bars.from_rows(first), actual, INTERVAL)
    assert observed["label_available_at"] == 2 * INTERVAL
    assert post_mortem(row, receipt, observed, Bars.from_rows(path[:2]), 0, INTERVAL) is None
    report = post_mortem(row, receipt, observed, Bars.from_rows(path), 0, INTERVAL)
    assert report["available_at"] == 4 * INTERVAL
    assert report["attribution"] == {"ex_ante": [], "ex_post": ["stop_too_tight"]}
    assert report["variants"]["stop_wider_0_5_atr"]["outcome"] == "tp"
    assert report["variants"]["no_trade"]["net_r"] == 0.0
    assert report["variants"]["hold_to_horizon"]["net_r"] == pytest.approx(1.7576)
    assert observed["observed_slippage_r"] is None


def test_normal_variance_requires_ex_ante_coverage():
    row = {"side": "long", "entry": 100.0, "stop": 98.0, "target1": 103.0, "created_at": INTERVAL,
           "timeframe": "1m", "horizon_bars": 2}
    receipt = dossier({"timeframes": [{"timeframe": "1d", "bias": "long"}], "analysisSnapshot": {
        "inputs": [{}], "packet": {"facts": [{"id": "atr.14", "value": 1.0}]}, "regime": "long",
    }}, "paper", row)
    bars = Bars.from_rows([(INTERVAL, 100, 100, 98, 98, 1), (2 * INTERVAL, 98, 99, 98, 99, 1)])
    observed = outcome(row, bars, Resolution("sl", 98, INTERVAL, -1.0, bars_seen=1), INTERVAL)
    report = post_mortem(row, receipt, observed, bars, 0, INTERVAL)
    assert report["attribution"] == {"ex_ante": [], "ex_post": ["normal_variance"]}


def test_down_migration_preserves_ledger_and_refuses_nonempty_dossier():
    with sqlite3.connect(":memory:") as db:
        db.executescript("CREATE TABLE ledger (id TEXT);" + UP)
        db.execute("INSERT INTO learning_dossiers_v1 VALUES ('one','replay',0,NULL,'sha','{}')")
        db.commit()
        with pytest.raises(ValueError, match="Export learning"):
            downgrade(db)
        catalog = "SELECT name FROM sqlite_master WHERE type='table'"
        assert set(TABLES) <= {row[0] for row in db.execute(catalog)}
        db.execute("DELETE FROM learning_dossiers_v1")
        db.commit()
        downgrade(db)
        assert [row[0] for row in db.execute(catalog)] == ["ledger"]


def test_replay_upload_resumes_idempotently_and_rejects_changed_batches():
    store = LedgerStore(":memory:")
    try:
        store.stage_replay_dossiers("job", [(INTERVAL, {"packetHash": "a"})])
        assert store.staged_replay_manifest("job", [INTERVAL, 2 * INTERVAL]) is None
        store.stage_replay_dossiers("job", [
            (INTERVAL, {"packetHash": "a"}), (2 * INTERVAL, {"packetHash": "b"}),
        ])
        first = store.staged_replay_manifest("job", [INTERVAL, 2 * INTERVAL])
        assert first is not None
        with pytest.raises(ValueError, match="conflicts"):
            store.stage_replay_dossiers("job", [(INTERVAL, {"packetHash": "changed"})])
        assert store.staged_replay_manifest("job", [INTERVAL, 2 * INTERVAL]) == first
    finally:
        store.close()


def test_weekly_review_is_local_immutable_and_uses_the_completed_utc_week():
    store = LedgerStore(":memory:")
    try:
        now = 1_797_000_000_000
        end = last_week_end(now)
        weekly_learning_report(store, now)
        report = store.weekly_learning_report(end)
        assert report["report"]["week_ended_at"] == end
        assert report["report"]["source"] == "local_deterministic"
        assert report["report"]["completed_loss_reviews"] == 0
        weekly_learning_report(store, now + 1000)
        assert store.weekly_learning_report(end) == report
    finally:
        store.close()
