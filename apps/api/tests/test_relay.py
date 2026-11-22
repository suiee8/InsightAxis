from __future__ import annotations

import asyncio
from typing import Any

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.relay.livebar import TradeBarAssembler
from insightaxis_api.relay.sources import PollSource, TradeSource, coalesce
from insightaxis_api.store import CandleStore
from insightaxis_api.timeframes import Timeframe

from .conftest import MIN, T_NOW, FakeProvider

B0 = T_NOW - T_NOW % MIN


# ---- assembler ---------------------------------------------------------------------------


def test_assembler_seed_trades_rollover_and_reconcile() -> None:
    a = TradeBarAssembler(MIN)
    rows = [[B0 - MIN, 1, 2, 0.5, 1.5, 10], [B0, 1.5, 1.6, 1.4, 1.55, 3]]
    a.seed(rows, B0 + 10_000, 2_000, cut_ts=B0 + 9_000)
    assert a.forming and a.forming.t == B0 and a.last_closed and a.last_final
    assert a.on_trade(B0 + 8_000, 9.0, 1) == []  # inside the REST snapshot
    ev = a.on_trade(B0 + 11_000, 1.7, 2)
    assert ev[0].kind == "forming" and ev[0].bar and ev[0].bar.h == 1.7 and ev[0].bar.v == 5
    roll = a.on_trade(B0 + MIN + 1, 1.8, 1)
    assert [e.kind for e in roll] == ["close", "forming"]
    assert roll[0].bar and roll[0].bar.c == 1.7 and not roll[0].final
    # REST says the closed bar had one more trade: amend, final.
    amend = a.reconcile([[B0, 1.5, 1.75, 1.4, 1.72, 5.5]], B0 + MIN + 5_000, 2_000)
    assert len(amend) == 1 and amend[0].kind == "amend" and amend[0].final and amend[0].bar.c == 1.72  # type: ignore[union-attr]
    assert a.reconcile([[B0, 1.5, 1.75, 1.4, 1.72, 5.5]], B0 + MIN + 6_000, 2_000) == []


def test_assembler_clock_close_gap_fill_and_resync() -> None:
    a = TradeBarAssembler(MIN)
    a.on_trade(B0 + 1, 10.0, 1)
    assert a.on_clock(B0 + 59_000) == []
    ev = a.on_clock(B0 + 2 * MIN + 5)
    assert (
        [e.kind for e in ev] == ["close", "close"] and ev[1].bar and ev[1].bar.v == 0 and ev[1].bar.c == 10.0
    )
    b = TradeBarAssembler(MIN)
    b.on_trade(B0, 1.0, 1)
    assert b.on_trade(B0 + 1000 * MIN, 1.0, 1)[-1].kind == "resync"


def test_coalesce_keeps_closes_and_last_forming() -> None:
    a = TradeBarAssembler(MIN)
    evs = (
        a.on_trade(B0, 1, 1)
        + a.on_trade(B0 + 1, 2, 1)
        + a.on_trade(B0 + MIN, 3, 1)
        + a.on_trade(B0 + MIN + 1, 4, 1)
    )
    out = coalesce(evs)
    assert [e.kind for e in out] == ["close", "forming"] and out[-1].bar and out[-1].bar.c == 4


# ---- sources -----------------------------------------------------------------------------


def test_poll_source_diff_emits_forming_close_and_amend() -> None:
    p = FakeProvider("yahoo")
    msgs: list[dict[str, Any]] = []
    s = PollSource("yahoo:X:1m", p, "X", Timeframe.M1, msgs.append, interval_s=15)
    rows = [[B0 - MIN, 1, 2, 0.5, 1.5, 10], [B0, 1.5, 1.6, 1.4, 1.55, 3]]
    assert [e.kind for e in s.diff(rows, B0 + 10_000)] == ["close", "forming"]
    assert s.diff(rows, B0 + 20_000) == []  # nothing changed
    rows2 = [[B0 - MIN, 1, 2, 0.5, 1.6, 11], [B0, 1.5, 1.7, 1.4, 1.65, 4]]
    assert [e.kind for e in s.diff(rows2, B0 + 30_000)] == ["amend", "forming"]
    # Market closed for days: old final bars are not re-sent on every poll.
    later = B0 + 3 * 86_400_000
    assert [e.kind for e in s.diff(rows2, later)] == ["close"]  # the formerly forming bar is now final
    assert s.diff(rows2, later + 15_000) == []


class FakePro:
    def __init__(self, batches: list[list[dict[str, Any]]]) -> None:
        self.batches = batches

    async def watch_trades(self, symbol: str) -> list[dict[str, Any]]:
        if not self.batches:
            await asyncio.sleep(3600)
        await asyncio.sleep(0)
        return self.batches.pop(0)

    async def close(self) -> None:
        return None


async def test_trade_source_streams_seed_then_trades(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("insightaxis_api.relay.sources.now_ms", lambda: T_NOW)
    p = FakeProvider()
    msgs: list[dict[str, Any]] = []
    pro = FakePro(
        [
            [{"timestamp": B0 + 1, "price": 1.0, "amount": 1.0}],  # buffered before the seed
            [{"timestamp": T_NOW + 100, "price": 999.0, "amount": 2.0}],
            [{"timestamp": B0 + MIN + 5, "price": 1000.0, "amount": 1.0}],
        ]
    )
    src = TradeSource("binance:BTC/USDT:1m", p, "BTC/USDT", Timeframe.M1, msgs.append, pro=pro)
    src.start()
    for _ in range(50):
        await asyncio.sleep(0.01)
        if sum(1 for m in msgs if m.get("type") == "bar") >= 5:
            break
    await src.stop()
    bars = [m for m in msgs if m["type"] == "bar"]
    kinds = [(m["kind"], m["bar"][0] - B0) for m in bars]
    assert kinds[:2] == [("close", -MIN), ("forming", 0)]  # seed
    assert ("forming", 0) in kinds[2:] and ("close", 0) in kinds and ("forming", MIN) in kinds
    trade_bar = next(m for m in bars[2:] if m["kind"] == "forming" and m["bar"][0] == B0)
    assert trade_bar["bar"][2] == 999.0 and trade_bar["src_ts"] == T_NOW + 100
    assert any(m["type"] == "status" and m["state"] == "live" for m in msgs)


# ---- WebSocket gateway -------------------------------------------------------------------


@pytest.fixture
def relay_app(settings: Settings, store: CandleStore) -> Any:
    yahoo = FakeProvider("yahoo", symbols=("AAPL",))
    yahoo.settle_ms = 90_000
    return create_app(
        settings,
        providers={"yahoo": yahoo, "binance": FakeProvider()},
        store=store,
        pro_factory=lambda v: FakePro([]),
    )


def test_ws_rejects_foreign_origin(relay_app: Any) -> None:
    with TestClient(relay_app) as c, pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect("/ws/v1/live", headers={"origin": "https://evil.example"}) as ws:
            ws.receive_text()
    assert e.value.code == 4403


def test_ws_subscribe_poll_stream_and_errors(relay_app: Any) -> None:
    with (
        TestClient(relay_app) as c,
        c.websocket_connect("/ws/v1/live", headers={"origin": "http://localhost:3000"}) as ws,
    ):
        assert ws.receive_json()["type"] == "hello"
        ws.send_json({"op": "ping", "t": 123.5})
        pong = ws.receive_json()
        assert pong["type"] == "pong" and pong["t"] == 123.5
        ws.send_text("not json")
        assert ws.receive_json()["type"] == "error"
        ws.send_json({"op": "subscribe", "venue": "yahoo", "symbol": "MSFT", "tf": "1m"})
        err = ws.receive_json()
        assert err["type"] == "error" and err["id"] == "yahoo:MSFT:1m"
        ws.send_json({"op": "subscribe", "venue": "yahoo", "symbol": "aapl; drop", "tf": "1m"})
        assert ws.receive_json()["type"] == "error"
        ws.send_json({"op": "subscribe", "venue": "yahoo", "symbol": "AAPL", "tf": "1m"})
        got: list[dict[str, Any]] = []
        while len([m for m in got if m["type"] == "bar"]) < 3:
            got.append(ws.receive_json())
        assert got[0] == {"type": "subscribed", "id": "yahoo:AAPL:1m"}
        bars = [m for m in got if m["type"] == "bar"]
        assert all(m["id"] == "yahoo:AAPL:1m" for m in bars)
        assert bars[-1]["kind"] == "forming"
        status = [m for m in got if m["type"] == "status"]
        assert not status or (status[0]["transport"] == "poll" and status[0]["delayed"] is True)
