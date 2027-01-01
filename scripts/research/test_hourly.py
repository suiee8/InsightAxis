import json
from hashlib import sha256

import hourly_dataset as data
import hourly_experiment as model
import numpy as np
import pytest


def candles(day):
    bars = []
    for i in range(24):
        stamp = data.epoch(day) + i * data.HOUR
        close = 100 + (i + day.day) % 5 - 2
        bars.append([stamp, 100, 103, 97, close, i + 1, 1])
    return {"symbol": "BTCUSDT", "day": str(day), "bars": {"1h": bars}, "gaps": []}


@pytest.mark.parametrize("invalid", [False, True, "5", None, 10**400])
def test_invalid_candle_is_quarantined_before_float_conversion(monkeypatch, invalid):
    def load(symbol, day):
        doc = candles(day)
        doc["symbol"] = symbol
        for bar in doc["bars"]["1h"]:
            bar[1:] = [100, 100, 100, 100, 10, 5]
        if symbol == "BTCUSDT":
            doc["bars"]["1h"][5][-1] = invalid
        return doc

    monkeypatch.setattr(data, "load_day", load)
    report = data.collect(data.START + data.DAY)
    assert report["markets"]["BTCUSDT"] == []
    assert report["excluded"] == [["BTCUSDT", str(data.START), "ValueError"]]
    assert len(report["markets"]["ETHUSDT"]) == 17
    assert report["markets"]["ETHUSDT"][0][-2] == 0


@pytest.mark.parametrize(("column", "value"), [(-1, False), (1, "0.0"), (0, True)])
def test_invalid_sample_types_cannot_enter_training(column, value):
    rows = data.examples(candles(data.START), "BTCUSDT", data.START)
    rows[0][column] = value
    with pytest.raises(ValueError, match="numeric"):
        model.evaluate(rows, data.epoch(data.START + data.DAY))


def test_target_and_embargo_are_excluded():
    doc = candles(data.START)
    before = data.examples(doc, "BTCUSDT", data.START)[0]
    bars = doc["bars"]["1h"]
    bars[6][4] = 102
    bars[7][4] = 99 if before[-1] else 101
    after = data.examples(doc, "BTCUSDT", data.START)[0]
    assert before[:-1] == after[:-1] and before[-1] != after[-1]
    bars[8][0] = bars[7][0]
    with pytest.raises(ValueError, match="duplicated"):
        data.examples(doc, "BTCUSDT", data.START)


def test_replay_quarantine_and_input_digest(monkeypatch):
    def load(symbol, day):
        doc = candles(day)
        doc["symbol"] = symbol
        if symbol == "XAGUSDT":
            doc["gaps"] = ["1h"]
        if symbol == "ETHUSDT" and day == data.START:
            doc["bars"]["1h"][3][4] = np.nan
        return doc

    monkeypatch.setattr(data, "load_day", load)
    end = data.START + 10 * data.DAY
    first = data.collect(end)
    assert first == data.collect(end)
    assert len(first["excluded"]) == 11
    raw = json.dumps(first).encode()
    key = sha256(raw).hexdigest()
    report = model.experiment(raw, key)
    assert report == model.experiment(raw, key)
    assert not report["promotion"] and report["markets"]["BTCUSDT"]["scored"] == 51
    assert report["markets"]["XAGUSDT"]["scored"] == 0
    with pytest.raises(ValueError, match="digest"):
        model.experiment(raw + b" ", key)
    rows = first["markets"]["ETHUSDT"]
    with pytest.raises(ValueError, match="ordering"):
        model.evaluate([rows[0], *rows], data.epoch(end))


def test_future_labels_cannot_change_earlier_forecasts():
    days = [data.START + n * data.DAY for n in range(9)]
    rows = [r for day in days for r in data.examples(candles(day), "BTCUSDT", day)]
    end = data.epoch(days[-1] + data.DAY)
    before = model.evaluate(rows, end)
    for row in rows[-17:]:
        row[-1] = 1 - row[-1]
    after = model.evaluate(rows, end)
    assert before["brier"] != after["brier"]
    assert before["prediction_digest"] == after["prediction_digest"]


def test_restore_isolated_replay_and_tamper_detection(tmp_path, monkeypatch):
    import sqlite3
    from contextlib import closing

    import phase25_forward as forward
    import research_checks as checks

    day = data.START + 10 * data.DAY
    backups = tmp_path / "backups"
    backups.mkdir()
    path = backups / f"{day}.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.execute(
            "CREATE TABLE journal(id TEXT,t INTEGER,kind TEXT,payload BLOB,hash TEXT,PRIMARY KEY(id,t,kind))"
        )
        forward.record(db, "trial", 1, "decision", {"score": 0.6})
    original = path.read_bytes()
    monkeypatch.setattr(
        data, "load_day", lambda symbol, date: candles(date) | {"symbol": symbol}
    )
    first = checks.daily(tmp_path, day)
    assert first["restore"]["verified"] == 1
    assert checks.daily(tmp_path, day) == first
    assert path.read_bytes() == original

    import runpy
    from pathlib import Path

    health_path = Path(__file__).resolve().parents[2] / "deploy/recorder/check.py"
    daily_check = runpy.run_path(str(health_path))["daily_check"]
    monkeypatch.setitem(daily_check.__globals__, "ROOT", tmp_path)
    assert daily_check(day)["verified_backup_entries"] == 1
    assert daily_check(day + data.DAY) is None
    with closing(sqlite3.connect(path)) as db:
        db.execute("UPDATE journal SET hash='invalid'")
        db.commit()
    with pytest.raises(ValueError, match="Journal drift"):
        checks.restore_check(path)
