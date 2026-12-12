import time
from types import SimpleNamespace as Obj

import numpy as np
import pytest
from fastapi import HTTPException

from insightaxis_api.ledger.perp_models import settle, status, EARLIEST
from insightaxis_api.ledger.quant_routes import JournalSnapshot, save_snapshot, track, journal
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

TF = Timeframe.M5


@pytest.mark.parametrize("sign", [1, -1])
def test_paper(sign):
    bars = Bars(
        EARLIEST + np.arange(48) * TF.ms, *[np.full(48, x, dtype=float) for x in (100, 101, 99, 100, 1)]
    )
    plan = dict(
        side="long" if sign == 1 else "short",
        kind="market",
        entry=100,
        stop=100 - sign * 2,
        target1=100 + sign * 4,
    )

    def score(funding=()):
        return settle(plan, bars, EARLIEST, TF, funding)

    assert score(None)["net_r"] is None
    bars.h[2], bars.l[2] = 105, 95
    r = score([(EARLIEST + TF.ms, 0.001, 100)])
    assert r["ambiguous"] and r["gross_r"] == -1
    assert r["net_r"] == pytest.approx(-1 - 0.0012 * (100 + plan["stop"]) / 2 - sign * 0.05)
    bars.o[2] = 100 - sign * 4
    assert score()["gross_r"] == -2
    plan.update(kind="limit", entry=100 - sign * 6)
    assert score()["reason"] == "unfilled"
    bars.ts[3] += 1
    assert score() is None


def test_manual_only(tmp_path):
    quant = QuantStudies(tmp_path / "test.sqlite")
    req = Obj(app=Obj(state=Obj(quant=quant)))
    symbol = "BTC/USDT:USDT"
    assert all(not m["valid"] for m in status(tmp_path, symbol, "5m")["models"])
    fields = dict(id="a" * 64, symbol=symbol, timeframe=TF)
    row = JournalSnapshot(
        **fields,
        captured=int(time.time() * 1000),
        body=dict(**fields, verdict="No trade", chosen={"side": "long"}),
    )
    with pytest.raises(HTTPException):
        save_snapshot(req, row)
    row.body["chosen"] = None
    save_snapshot(req, row)
    for _ in range(2):
        track(req, row.id)
    assert len(journal(req)) == 1 and journal(req)[0]["outcome"]["status"] == "abstained"
    with quant.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM quant_observations").fetchone()[0] == 0


def test_cells():
    from insightaxis_api.ledger.perp_models import calibration_cell

    rows = [
        dict(
            p=0.71,
            rr1=2,
            acted=True,
            ambiguous=False,
            start=i * 2,
            end=i * 2 + 1,
            net_r=1.9 if i % 4 else -1.1,
            exit="tp" if i % 4 else "sl",
        )
        for i in range(60)
    ]
    score = calibration_cell(rows, 0.72, 2, 120)
    assert score["n"] == 60 and score["bound"][0] > 0
    assert calibration_cell(rows, 0.72, 2, 119) is None
    assert calibration_cell(rows, 0.72, 1.9, 120) is None
    assert calibration_cell(rows[:29], 0.72, 2, 120) is None


@pytest.mark.asyncio
async def test_cached_frame(store, settings, fake, monkeypatch):
    from insightaxis_api.ledger.quant_routes import frame
    from insightaxis_api.timeframes import last_closed_open

    now = EARLIEST + 1200 * TF.ms + 10000
    monkeypatch.setattr("insightaxis_api.ledger.quant_routes.time", Obj(time=lambda: now / 1000))
    symbol = "BTC/USDT:USDT"
    req = Obj(app=Obj(state=Obj(store=store, settings=settings, providers={"binance": fake})))
    end = last_closed_open(TF, now, fake.settle_ms)
    bars = Bars(
        end - np.arange(999, -1, -1) * TF.ms, *[np.full(1000, x, dtype=float) for x in (100, 101, 99, 100, 1)]
    )
    store.upsert("binance", symbol, TF.value, bars)
    data = await frame(req, symbol, TF)
    assert data["series"]["5m"]["ts"] == bars.ts.tolist()
    now += TF.ms
    with pytest.raises(HTTPException):
        await frame(req, symbol, TF)
    assert not fake.range_calls and not fake.latest_calls
