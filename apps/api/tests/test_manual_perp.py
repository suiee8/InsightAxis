import numpy as np
import pytest
from fastapi import HTTPException

from insightaxis_api import record_json
from insightaxis_api.ledger.manual_perp import finish, mean_interval, pending, record, resolve_manual, results
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe


@pytest.mark.parametrize("offset", [0, 12, 23])
def test_volatility_window_includes_preceding_close_at_all_hours(offset):
    from insightaxis_api.ledger.perp_models import EARLIEST
    from insightaxis_api.ledger.quant_routes import _frame_window

    day = Timeframe.D1.ms
    tf = Timeframe.M5
    midnight = EARLIEST + 10 * day
    now = midnight + offset * Timeframe.H1.ms
    start, end, limit = _frame_window(tf, Timeframe.H4, now, 0)
    assert start <= midnight - 3 * day - tf.ms
    assert end == now - tf.ms
    assert (end - start) // tf.ms + 1 == limit
    assert _frame_window(tf, tf, EARLIEST + tf.ms, 0)[0] == EARLIEST


@pytest.mark.parametrize("side,sign", [("long", 1), ("short", -1)])
def test_manual_isolation(tmp_path, side, sign):
    store = QuantStudies(tmp_path / "quant.db")
    tf = Timeframe.M5
    now = 1797033600000 + 1000
    receipt = "a" * 64
    candidate = "b" * 64
    plan = {
        "id": candidate,
        "side": side,
        "kind": "market",
        "multiple": 2,
        "entry": 99,
        "base": {"probability": 0.34},
    }
    packet = {
        "asOf": now - 1000 - tf.ms,
        "atr": 2,
        "regime": "neutral",
        "candidates": [plan],
        "verdict": "No trade",
    }
    with store.connect() as db:
        db.execute(
            "INSERT INTO perp_journal VALUES(?,?,?,?,?,NULL,NULL)",
            (receipt, "BTC/USDT:USDT", "5m", now, record_json.dumps(packet)),
        )
    with pytest.raises(HTTPException):
        record(store, receipt, "c" * 64, now)
    with pytest.raises(HTTPException):
        record(store, receipt, candidate, now + tf.ms)
    key = record(store, receipt, candidate, now)["id"]
    assert record(store, receipt, candidate, now)["id"] == key
    assert not pending(store, now)
    doc = record_json.loads(pending(store, now + 50 * tf.ms)[0]["dossier"])
    assert doc["start"] == now - 1000 + tf.ms
    bars = Bars(
        doc["start"] + np.arange(48) * tf.ms, *[np.full(48, x, dtype=float) for x in (100, 101, 99, 100, 1)]
    )
    bars.h[2] = 105
    bars.l[2] = 95
    tie = resolve_manual(doc, bars, tf, [])
    assert tie["ambiguous"] and tie["exit"] == "sl"
    bars.o[2] = 100 - sign * 4
    gap = resolve_manual(doc, bars, tf, [(doc["start"] + tf.ms, 0.001, 100)])
    assert gap["gross_r"] == -2 and gap["funding_r"] == pytest.approx(-sign * 0.05)
    bars.h[2] = max(100, bars.o[2])
    bars.l[2] = min(100, bars.o[2])
    out = resolve_manual(doc, bars, tf, [])
    assert out["exit_reason"] == "stop_gap" and out["attribution"]
    assert out["net_r"] == pytest.approx(-2 - 0.0012 * (100 + bars.o[2]) / 2)
    finish(store, key, out, now)
    summary = results(store)
    assert summary["total"] == summary["n"] == 1
    assert summary["meanInterval"] is None
    assert mean_interval(range(30), [1.] * 30) == [1., 1.]
    assert summary["calibration"][0]["observed"] == 0 and summary["interval"][1] > 0
    with store.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM quant_observations").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM quant_trials").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM quant_studies").fetchone()[0] == 0
        assert db.execute("SELECT tracked FROM perp_journal").fetchone()[0] is None
