import copy
import io
from datetime import date
from types import SimpleNamespace

import phase28_data as feed
import phase28_learning as learn
import phase28_worker as worker
import pytest
from fastapi import HTTPException
from insightaxis_api.ledger import automation as auto
from insightaxis_api.ledger.quant_routes import automation_action
from phase28_archive import summarize


def test_scope_closed_day():
    with pytest.raises(ValueError):
        feed.guard("BTCUSD", feed.START)
    with pytest.raises(ValueError):
        feed.guard("ETHUSDT", date.max)
    with pytest.raises(ValueError):
        feed.guard("ETHUSDT", feed.START - feed.DAY)
    with pytest.raises(ValueError):
        feed.candles([], 0, 60000, "1m")
    assert feed.valid_funding("BTCUSDT", 0, []) == []
    assert feed.valid_oi("ETHUSDT", 0, []) == []


def test_immutable_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(feed, "ROOT", tmp_path)
    doc = {"day": str(feed.START), "symbol": "BTCUSDT"}
    feed.save_day(doc)
    assert feed.load_day("BTCUSDT", feed.START) == doc
    with pytest.raises(ValueError):
        feed.save_day(doc)
    next(tmp_path.rglob("*.gz")).write_bytes(b"corrupt")
    with pytest.raises(OSError):
        feed.load_day("BTCUSDT", feed.START)


def test_no_future_and_rollback(tmp_path):
    base = learn.plan_cells._read(
        learn.plan_cells.PATH, learn.plan_cells.PATH.stat().st_mtime_ns
    )
    cells = copy.deepcopy(base["cells"])
    t = feed.epoch(feed.START + feed.DAY)
    for v in cells.values():
        v["periodEnd"] = t
    doc = {
        "cells": cells,
        "parent": learn.plan_cells.DIGEST,
        "published": t + 1000,
        "cutoff": t,
        "generator": "synthetic",
        "version": auto.VERSION,
    }
    first = learn.publish(tmp_path, doc)
    assert auto.snapshot(tmp_path, t) is None
    assert learn.publish(tmp_path, doc) == first
    assert (
        auto.development(tmp_path, "BTC/USDT:USDT", "1h", t + 1001)["fingerprint"]
        == first
    )
    second = learn.publish(tmp_path, dict(doc, generator="synthetic2"))
    (tmp_path / "versions" / (second + ".json")).write_bytes(b"changed")
    assert auto.snapshot(tmp_path, t + 2000)[1:] == (first, "previous")
    assert learn.publish(tmp_path, doc) == first
    assert auto.snapshot(tmp_path, t + 2000)[2] == "current"
    with pytest.raises(ValueError):
        learn.publish(tmp_path, dict(doc, cells={}))
    assert (
        auto.development(tmp_path, "BTC/USDT:USDT", "1h", t)["fingerprint"]
        == learn.plan_cells.DIGEST
    )


def test_controls_and_interruption(tmp_path, monkeypatch):
    monkeypatch.setattr(worker, "ROOT", tmp_path)
    calls = []

    def fail():
        calls.append(1)
        raise TimeoutError

    monkeypatch.setattr(worker, "pulse", fail)
    auto.control(tmp_path, "pause")
    worker.main("pulse")
    assert not calls
    auto.control(tmp_path, "resume")
    with pytest.raises(TimeoutError):
        worker.main("pulse")
    worker.main("pulse")
    assert calls == [1]
    assert auto.report(tmp_path, "health")["workers"]["pulse"]["retry"]
    with pytest.raises(ValueError):
        auto.control(tmp_path, "order")
    req = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(settings=SimpleNamespace(app_mode="demo"))
        )
    )
    with pytest.raises(HTTPException):
        automation_action(req, "refresh")


def test_tape_duplicates_and_duration():
    valid = "id,p,q,f,l,t,m\n10,10,3,1,2,100,false\n"
    assert summarize(io.StringIO(valid), "aggTrades", 0)["values"][0] == [1, 3, 3]
    with pytest.raises(ValueError):
        summarize(io.StringIO(valid + "10,11,2,2,3,200,true\n"), "aggTrades", 0)


def test_receipt_roundtrip_and_lag(tmp_path, monkeypatch):
    import phase28_archive as archive

    monkeypatch.setattr(archive, "ROOT", tmp_path)
    values = {i: [1, 3, 3 if i < 10 else 0] for i in range(12)}
    monkeypatch.setattr(archive, "archive", lambda *args: {"values": values})
    result = archive.enrich("BTCUSDT", feed.START, "aggTrades")
    assert archive.enrich("BTCUSDT", feed.START, "aggTrades") == result
    doc = {
        "bars": {"1m": [[0]]},
        "gaps": [],
        "oi": [1, 2, 1],
        "context": {"aggTrades": result["values"]},
    }
    tags = learn.context_at(doc, 60000, 600000)
    assert tags == {"takers": "buy", "OI": "rising"}


def test_daily_gap_and_maturity():
    w = learn.Window("1m", 0.01)
    bars = [[i * 60000, 100, 101, 99, 100, 1, 0] for i in range(71)]
    bars[25][2] = 105
    doc = {
        "bars": {"1m": bars[:70]},
        "gaps": [],
        "day": "example",
        "events": [[0, 0, 1]],
    }
    w.day(doc, "1m")
    assert not w.results["long"]
    w.day({**doc, "bars": {"1m": bars[70:]}}, "1m")
    assert w.results["long"][0][1] == 1
    w.day({**doc, "gaps": ["1m"]}, "1m")
    assert w.i == 0 and w.gaps == ["example"]
    base = {"n": 0, "hits": 0, "recent": 0, "first": None, "fundingN": 0, "carry": None}
    result = learn.update(base, w.results["long"])
    assert result["p"] == pytest.approx((1 + 4 / 3) / 5)
    assert result["priorShare"] == 0.8 and base["n"] == 0
