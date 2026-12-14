import copy
from datetime import date

import oi_v1
import pytest
import silver_v1 as silver


def test_order_and_parent_bounds(tmp_path):
    path = tmp_path / "input"
    path.write_bytes(b"fresh")
    sha = oi_v1.digest(b"fresh")
    assert oi_v1.pinned(path, sha) == b"fresh"
    path.write_bytes(b"changed")
    with pytest.raises(ValueError):
        oi_v1.pinned(path, sha)
    with pytest.raises(ValueError):
        oi_v1.series("BTCUSDT", 0)
    with pytest.raises(ValueError):
        oi_v1.recovered("XAGUSDT", date(2026, 10, 31), {})


def test_asof_cannot_read_future_rows(monkeypatch):
    start = oi_v1.epoch_ms(oi_v1.START)
    monkeypatch.setattr(
        oi_v1, "load", lambda _: ({"hashes": {"oi": oi_v1.BASE["BTCUSDT"]}}, {"oi": []})
    )
    monkeypatch.setattr(
        oi_v1,
        "recovered",
        lambda *args: [(start + i * 300000, 2.0) for i in range(288)],
    )
    assert oi_v1.series("BTCUSDT", start + 299999) == [(start, 2.0)]


def test_only_empty_minutes_can_explain_conflict():
    children = [
        (0, 9, 9, 9, 9, 0, 0),
        (60000, 10, 10, 10, 10, 2, 2),
        (120000, 8, 8, 8, 8, 3, 0),
    ]
    bar = (0, 10, 10, 8, 8, 5, 2)
    trades = [
        {"a": 10, "p": 10, "q": 2, "m": False, "T": 62000},
        {"a": 11, "p": 8, "q": 3, "m": True, "T": 121000},
    ]
    silver.reconcile(children, bar, trades, 180000)
    for bad in [
        children[1:],
        children[::-1],
        [children[0], (60000, 10, 10, 10, 10, 1, 1), children[2]],
    ]:
        with pytest.raises(ValueError):
            silver.reconcile(bad, bar, trades, 180000)
    for bad in [
        trades[:1],
        [dict(trades[0], T=2000), trades[1]],
        [trades[0], dict(trades[1], a=13)],
    ]:
        with pytest.raises(ValueError):
            silver.reconcile(children, bar, bad, 180000)


def test_scope_and_fail_closed(monkeypatch):
    meta = {"gaps": {"1m": [0], "3m": [0], "5m": [0], "4h": [0]}}
    saved = copy.deepcopy(meta)
    assert silver.session("BTCUSDT", silver.END, meta) == (meta, None)
    assert silver.session("XAGUSDT", date(2026, 12, 14), meta) == (meta, None)
    assert silver.session("XAGUSDT", silver.END, meta)[0] is None
    monkeypatch.setattr(silver, "verify", lambda _: {"version": "test"})
    resolved, _ = silver.session("XAGUSDT", silver.END, meta)
    assert resolved["gaps"] == {"1m": [], "3m": [], "5m": [], "4h": [0]}
    assert meta == saved
