import sqlite3
from datetime import date
from urllib.error import URLError

import phase25_forward as forward
import phase28_worker as worker
import pytest
import silver_v2
from phase28_learning import score_published


def test_partial_pulse_is_visible_and_recovers(monkeypatch, tmp_path):
    monkeypatch.setattr(worker, "ROOT", tmp_path)
    results = iter([["BTCUSDT/1m URLError"], []])
    monkeypatch.setattr(worker, "pulse", lambda: {"problems": next(results)})
    path = tmp_path / "pulse-health.json"
    worker.main("pulse")
    assert worker.read(path)["error"] and not worker.read(path)["retry"]
    worker.main("pulse")
    assert not worker.read(path)["error"] and worker.read(path)["ok"]


def test_only_previously_published_estimates():
    scores = score_published([(1, 0), (2, 1), (3, 0)], 0.5, [(1, 0.75), (2, 0.25)])
    assert scores == {"n": 2, "changed": 2, "brier": 0.0625, "baseline": 0.25}
    assert score_published([(1, 0)], 0.5, [(2, 1)])["n"] == 0


@pytest.mark.parametrize("error", [URLError("offline"), ValueError("3m conflict")])
def test_failed_market_does_not_suppress_other_decisions(monkeypatch, error):
    def capture(spec, t):
        if spec["symbol"] == "XAGUSDT":
            raise error
        return {"decision_at": t, "label_available_at": t + 60000}

    monkeypatch.setattr(forward, "capture", capture)
    monkeypatch.setattr(forward, "due", lambda spec, clock: [100])
    monkeypatch.setattr(forward, "now", lambda: 100)
    monkeypatch.setattr(forward, "publish", lambda *args: None)
    trials = [
        {"id": s, "spec": {"symbol": s, "timeframe": "1m", "forward": [999999]}}
        for s in ("XAGUSDT", "BTCUSDT")
    ]
    db = sqlite3.connect(":memory:")
    for _ in range(2):
        assert set(forward.run({"trials": trials}, db, 100)) == {"XAGUSDT"}
    assert not forward.journal(db, "XAGUSDT")
    assert list(forward.journal(db, "BTCUSDT")) == [(100, "decision")]
    db.close()


def test_fail_closed(monkeypatch):
    day = date(2026, 12, 20)
    with pytest.raises(ValueError):
        silver_v2.trades(day, b"changed", silver_v2.PINS[str(day)])
    meta = {"gaps": {"3m": [0], "5m": [0]}}

    def broken(*args):
        raise ValueError("bad evidence")

    monkeypatch.setattr(silver_v2, "verify", broken)
    result, proof = silver_v2.session("XAGUSDT", day, meta)
    assert result == meta and proof["error"]


def test_live_health_requires_worker_state(tmp_path, monkeypatch):
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "deploy/recorder/check.py"
    spec = importlib.util.spec_from_file_location("recorder_check", path)
    check = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(check)
    tmp_path = tmp_path / "phase28"
    monkeypatch.setattr(check, "ROOT", tmp_path)
    for job in ("pulse", "batch", "recorder"):
        worker.put(tmp_path / (job + "-health.json"), {"ok": check.now()})
    assert len(check.live_issues()) == 2
    worker.put(tmp_path / "pulse.json", {"problems": []})
    for backlog, expected in ((None, ["invalid backlog"]), (1, ["backlog"]), (0, [])):
        worker.put(tmp_path / "batch.json", {"problems": [], "backlog": backlog})
        assert check.live_issues() == expected

    trial = {"id": "test", "symbol": "XAGUSDT", "tf": "3m"}
    stamp = check.now()
    failure = {
        "attempt": stamp,
        "error": "ValueError",
        "detail": "Capture unavailable for 1 trials",
    }
    worker.put(tmp_path / "recorder-health.json", failure)
    for at, expected in (
        (stamp - 1, ["recorder"]),
        (stamp, ["recorder", "XAGUSDT 3m: 3m conflict"]),
    ):
        worker.put(
            tmp_path.parent / "phase25/last-capture-errors.json",
            {"at": at, "errors": {"test": "3m conflict"}},
        )
        assert check.live_issues([trial]) == expected
    worker.put(check.ROOT / "recorder-health.json", {"ok": stamp})
    assert check.live_issues([trial]) == []


def test_timer_dispatch(monkeypatch):
    import runpy
    from pathlib import Path

    import phase25_tick

    calls = []
    monkeypatch.setattr(phase25_tick, "scheduled", lambda: calls.append("evidence"))
    monkeypatch.setattr(worker, "main", calls.append)
    path = Path(__file__).resolve().parents[2] / "deploy/recorder/run.py"
    dispatch = runpy.run_path(str(path))["dispatch"]
    dispatch("evidence", 3)
    dispatch("pulse", 4)
    dispatch("batch", 4)
    dispatch("batch", 5)
    with pytest.raises(ValueError):
        dispatch("unknown", 10)
    assert calls == ["evidence", "pulse", "batch"]


def test_silver_window_accepts_only_verified_empty_minutes():
    import silver_window

    minutes = [
        (0, 4, 4, 4, 4, 0, 0),
        (60000, 5, 5, 5, 5, 2, 2),
        (120000, 5, 5, 5, 5, 0, 0),
    ]
    bars = [(0, 5, 5, 5, 5, 2, 2)]
    rows = [{"a": 9, "T": 60010, "p": "5", "q": "2", "m": False}]

    def tape(lo, hi):
        assert (lo, hi) == (0, 180000)
        return rows, "receipt"

    assert silver_window.compare(minutes, bars, 3, tape) == [
        {"start": 0, "trades": 1, "sha256": "receipt"}
    ]
    with pytest.raises(ValueError):
        silver_window.compare(minutes, [], 3, tape)
    rows[0]["T"] = 10
    with pytest.raises(ValueError):
        silver_window.compare(minutes, bars, 3, tape)


def test_silver_window_never_refetches_missing_candles(monkeypatch, tmp_path):
    import silver_window

    monkeypatch.setattr(silver_window.rest, "ROOT", tmp_path)
    monkeypatch.setattr(
        silver_window, "get_rows", lambda *args: pytest.fail("unexpected read")
    )
    with pytest.raises(ValueError, match="original candle receipt"):
        silver_window.recorded("1m", 0, 60000, [])
