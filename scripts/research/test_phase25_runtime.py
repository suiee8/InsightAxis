"""The migration keeps the original registrations and fails closed on new changes."""

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import phase25_forward as forward
import phase25_replay as replay
import phase25_runtime as runtime
import phase25_tick as tick
import pytest
from insightaxis_api import record_json


def test_verified_runtime_preserves_registration(monkeypatch):
    # Version drift is exercised separately, so this check also runs outside the pinned venv.
    monkeypatch.setattr(runtime, "version", runtime.VERSIONS.get)
    assert runtime.digest(Path(runtime.__file__).read_bytes()) == tick.RUNTIME
    parent = json.loads(replay.LEGACY.read_bytes())["family"]
    family = runtime.registered_family()
    actual = {
        name: runtime.digest((runtime.HERE / name).read_bytes())
        if name != "engine.mjs"
        else expected
        for name, expected in family["code"].items()
    }
    assert runtime.registered_code(parent, actual) == family["code"]
    patched = actual | {"engine.mjs": runtime.PATCHED_ENGINE}
    assert runtime.registered_code(parent, patched) == family["code"]
    assert replay.fingerprint(family) == tick.FAMILY
    assert len(replay.specs_for(family)) == 32
    for name in actual:
        with pytest.raises(ValueError, match="Recorder drift"):
            runtime.registered_code(parent, actual | {name: "x"})
    with pytest.raises(ValueError, match="files changed"):
        runtime.registered_code(parent, {})
    with pytest.raises(ValueError, match="Parent registration"):
        runtime.registered_code(parent | {"arms": []}, actual)


def test_changed_parent_or_encoder_rejected(monkeypatch, tmp_path):
    parent = json.loads(replay.LEGACY.read_bytes())["family"]
    monkeypatch.setattr(runtime, "version", lambda _: "changed")
    with pytest.raises(ValueError, match="version drift"):
        runtime.verify_parent(parent)
    bad = tmp_path / "new.py"
    bad.write_bytes(b"changed")
    monkeypatch.setattr(runtime, "EXTRA", {bad: "unreviewed"})
    with pytest.raises(ValueError, match="dependency drift"):
        runtime.verify_parent(parent)
    monkeypatch.setattr(runtime, "parent_path", lambda _: bad)
    with pytest.raises(ValueError, match="Parent drift"):
        runtime.verify_parent(parent)


def test_failed_rebuild_never_replaces_engine(tmp_path, monkeypatch):
    engine = tmp_path / "engine.mjs"
    engine.write_bytes(b"registered")
    monkeypatch.setattr(replay, "ROOT", tmp_path)
    monkeypatch.setattr(replay, "ENGINE", engine)
    monkeypatch.setattr(
        replay.subprocess, "run", lambda args, **kw: Path(args[-1]).write_bytes(b"bad")
    )
    with pytest.raises(ValueError, match="Unregistered"):
        replay.build()
    assert engine.read_bytes() == b"registered"


def test_daily_success_does_not_hide_later_bundle_drift(tmp_path, monkeypatch):
    monkeypatch.setattr(tick, "ROOT", tmp_path)
    monkeypatch.setattr(tick.time, "time", lambda: 0)
    monkeypatch.setattr(runtime, "version", runtime.VERSIONS.get)
    (tmp_path / "last-collection.json").write_text(
        json.dumps(
            {
                "day": str(datetime.now(UTC).date()),
                "amendment": tick.AMENDMENT,
                "runtime": tick.RUNTIME,
            }
        )
    )
    (tmp_path / "engine.mjs").write_bytes(b"unexpected")
    with pytest.raises(ValueError, match="Recorder drift engine.mjs"):
        tick.tick()


def test_record_capture_and_settlement_exactly_once(monkeypatch):
    # An isolated journal only. No real capture or saved study is accessed.
    spec = next(iter(replay.specs_for(runtime.registered_family()).values()))
    t = next(forward.due(spec, spec["forward"][-1]))
    report = {"trials": [{"id": "unit", "spec": spec}]}
    end = t + 49 * forward.INTERVALS[spec["timeframe"]]
    captured = {"decision_at": t, "available_at": t + 1, "label_available_at": end}
    result = {"arms": [{"net_r": 1.0e-8, "funding_r": 0.0}]}
    stats = {}
    monkeypatch.setattr(forward, "publish", lambda _, s: stats.update(s))
    monkeypatch.setattr(forward, "capture", lambda *_: captured)
    monkeypatch.setattr(forward, "now", lambda: t + 1)
    db = sqlite3.connect(":memory:")
    try:
        forward.run(report, db, t + 1)
        assert stats["unit"] == {"recorded": 1, "settled": 0, "missed": 0}
        monkeypatch.setattr(forward, "capture", lambda *_: pytest.fail("duplicate"))
        forward.run(report, db, t + 2)
        monkeypatch.setattr(forward, "now", lambda: end + 1)
        monkeypatch.setattr(forward, "settle_record", lambda *_: result)
        # End the test window before the next capture is due.
        spec["forward"] = [t, end + 1000]
        forward.run(report, db, end)
        monkeypatch.setattr(
            forward, "settle_record", lambda *_: pytest.fail("duplicate")
        )
        forward.run(report, db, end)
        assert stats["unit"] == {"recorded": 1, "settled": 1, "missed": 0}
        rows = forward.journal(db, "unit")
        assert rows[t, "decision"] == captured
        assert rows[t, "settlement"] == result
        assert record_json.loads(record_json.dumps(result)) == result
    finally:
        db.close()
