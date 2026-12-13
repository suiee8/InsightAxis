import itertools
import json
import sqlite3
from datetime import date

import phase25_data as data
import phase25_forward as forward
import phase25_replay as replay
import pytest
from insightaxis_api.ledger.phase25_status import snapshot
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.timeframes import Timeframe


def family():
    return {
        "prior": 229,
        "cap": 261,
        "inputs": {
            s: {"gaps": {tf: [] for tf in data.INTERVALS}} for s in data.SYMBOLS
        },
    }


@pytest.mark.parametrize(
    "day", [date(2025, 3, 1), date(2026, 10, 31), date(2024, 1, 1)]
)
def test_calendar_before_io(day, monkeypatch):
    monkeypatch.setattr(data, "capacity", lambda: pytest.fail("read before guard"))
    with pytest.raises(ValueError):
        data.candles("BTCUSDT", "1m", day, day + data.DAY, [])
    with pytest.raises(ValueError):
        forward.get_rows("BTCUSDT", "1m", data.epoch_ms(day), replay.D0 + 60000, [])


def test_exact_registration_and_drift(tmp_path, monkeypatch):
    monkeypatch.setattr(replay, "ROOT", tmp_path)
    f = family()
    specs = replay.specs_for(f)
    assert len(specs) == 32
    assert {tf for s, tf in replay.PAIRS if s == "BTCUSDT"} == set(data.EXTRA) | {"1d"}
    store = LedgerStore(tmp_path / "trials.sqlite")
    try:
        replay.register(store, f, specs)
        replay.register(store, f, specs)
        assert store.learning_trials(100)["n"] == 32
        with pytest.raises(ValueError):
            replay.register(store, f, specs | {"extra": {}})
        f["cap"] = 262
        with pytest.raises(ValueError):
            replay.register(store, f, specs)
    finally:
        store.close()


def test_contiguous_and_forward():
    f = family()
    f["inputs"]["XAGUSDT"]["gaps"]["5m"] = [7, 41]
    for spec in replay.specs_for(f).values():
        tf = spec["timeframe"]
        step = data.INTERVALS[tf]
        assert spec["anchor"] == (
            replay.D1 if spec["symbol"] == "XAGUSDT" else replay.D0
        )
        edges = spec["forward"]
        assert edges[0] >= replay.D1 + 7 * data.MS
        assert edges[-1] - edges[0] >= 3 * max(120 * data.MS, 36 * 49 * step)
        assert not list(forward.due(spec, edges[0] - 1))
        times = list(forward.due(spec, edges[-1]))
        assert len(times) >= 90
        assert all(
            t >= spec["anchor"] + 1000 * step
            and any(a <= t < t + 49 * step <= b for a, b in itertools.pairwise(edges))
            for t in times
        )
        assert all(b - a >= 49 * step for a, b in itertools.pairwise(times))


def test_missed_decisions_never_backfilled(monkeypatch):
    spec = next(iter(replay.specs_for(family()).values()))
    key = "test"
    t = next(forward.due(spec, spec["forward"][-1]))
    monkeypatch.setattr(
        forward, "capture", lambda *_: pytest.fail("retroactive capture")
    )
    stats = {}
    monkeypatch.setattr(
        forward, "publish", lambda report, summary: stats.update(summary)
    )
    db = sqlite3.connect(":memory:")
    forward.run(
        {"trials": [{"spec": spec, "id": key}]},
        db,
        t + data.INTERVALS[spec["timeframe"]],
    )
    assert stats[key] == {"recorded": 0, "settled": 0, "missed": 1}
    forward.record(db, key, t, "decision", {"decision_at": t})
    with pytest.raises(sqlite3.IntegrityError):
        forward.record(db, key, t, "decision", {})
    db.execute("UPDATE journal SET payload='{}'")
    with pytest.raises(ValueError):
        forward.journal(db, key)
    db.close()


def test_unavailable_corrupt_snapshot(tmp_path):
    root = tmp_path / "phase25"
    root.mkdir()
    path = root / "progress.json"
    symbol = "BTC/USDT:USDT"
    assert len(snapshot(tmp_path, symbol)["rows"]) == 11
    rows = [
        {"symbol": s, "tf": tf, "status": "Collecting history"}
        for tf in data.INTERVALS
        for s in data.SYMBOLS
    ]
    forward.atomic(path, {"rows": rows, "updated": forward.now()})
    assert (
        snapshot(tmp_path, symbol, Timeframe.M3)["rows"][0]["status"]
        == "Collecting history"
    )
    payload = json.loads(path.read_bytes())
    payload["data"]["rows"][0]["status"] = "Approved"
    path.write_text(json.dumps(payload))
    assert snapshot(tmp_path, symbol)["rows"][0]["status"] == "Data unavailable"


def test_shadow_count(tmp_path):
    main = LedgerStore(tmp_path / "main.sqlite")
    main.model_registry_root = tmp_path
    (tmp_path / "phase25").mkdir()
    extra = LedgerStore(tmp_path / "phase25" / "trials.sqlite")
    try:
        extra.register_learning_trial("a" * 64, {})
        assert main.shadow_registry_count() == 1
    finally:
        main.close()
        extra.close()


def test_complete_review_only():
    from phase25_display import summary

    spec = next(iter(replay.specs_for(family()).values()))
    assert summary({}, spec) is None
    records = {
        (0, "review"): {
            "missed": 0,
            "diagnostic": {
                "drawdown": [0, 0.04],
                "n": 90,
                "stress_r": {},
                "net_r": {"interval": [-0.1, 0.2]},
            },
        }
    }
    arm = {
        "acted": True,
        "net_r": 1,
        "stress_r": 0.8,
        "cost_r": 0.2,
        "funding_r": -0.01,
    }
    for start in spec["forward"][:-1]:
        for i in range(30):
            records[start + i * data.MS, "settlement"] = {"arms": [arm, arm]}
    metrics = summary(records, spec)
    assert metrics["win"].startswith("100.0%")
    assert "factor" not in metrics
    records[0, "review"]["missed"] = 1
    assert summary(records, spec) is None


def test_no_early_settlement(monkeypatch):
    spec = next(iter(replay.specs_for(family()).values()))
    t = spec["forward"][0]
    step = data.INTERVALS[spec["timeframe"]]
    monkeypatch.setattr(forward, "now", lambda: t + 48 * step)
    monkeypatch.setattr(
        forward, "get_rows", lambda *_: pytest.fail("early label access")
    )
    with pytest.raises(ValueError, match="Label timing"):
        forward.settle_record(
            spec,
            {
                "decision_at": t,
                "available_at": t + 1,
                "label_available_at": t + 49 * step,
            },
        )


def test_duplicate_range_and_mismatch():
    rows = [(1, 1, 1, 1, 1, 10, 2)]
    assert not data.matches(rows, rows * 2)
    assert not data.matches(rows, [(1, 1, 1, 1, 1, 10, 4)])
