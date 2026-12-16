from datetime import UTC, datetime
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi import HTTPException

from insightaxis_api import record_json
from insightaxis_api.ledger import manual_perp as paper
from insightaxis_api.ledger import plan_cells, quant_routes
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe


def test_cells_and_session(tmp_path, monkeypatch):
    def stamp(day, hour):
        return int(datetime(2026, 12, day, hour, tzinfo=UTC).timestamp() * 1000)

    metal = "XAU/USDT:USDT"
    assert quant_routes.live_session(metal, stamp(13, 22))[0] is True
    assert quant_routes.live_session(metal, stamp(13, 23))[0] is False
    assert quant_routes.live_session(metal, stamp(25, 12))[0] is None
    assert plan_cells.cell(metal, "4h", stamp(13, 22))["scope"] == "XAUUSDT/4h"
    assert plan_cells.cell(metal, "4h", stamp(10, 22)) is None
    corrupt = tmp_path / "cell.json"
    corrupt.write_bytes(b"{}")
    monkeypatch.setattr(plan_cells, "PATH", corrupt)
    assert plan_cells.cell(metal, "4h", stamp(13, 22)) is None


@pytest.mark.parametrize("symbol", ["XAU/USDT:USDT", "XAG/USDT:USDT"])
def test_reference_calendar(symbol):
    def status(utc):
        stamp = int(datetime.fromisoformat(utc).replace(tzinfo=UTC).timestamp() * 1000)
        return quant_routes.live_session(symbol, stamp)[0]

    assert status("2026-12-24T15:00") is None
    assert status("2026-12-28T15:00") is False
    assert status("2027-01-18T17:00") is None
    assert status("2027-01-19T22:00") is True
    assert status("2027-01-19T23:00") is False
    assert status("2027-06-06T21:59") is True
    assert status("2027-06-06T22:00") is False
    assert status("2027-06-07T21:00") is True
    assert status("2027-12-24T17:00") is None
    assert status("2028-01-04T17:00") is None


@pytest.mark.parametrize("side,sign", [("long", 1), ("short", -1)])
def test_selected_paper_only(tmp_path, monkeypatch, side, sign):
    studies = QuantStudies(tmp_path / "test.db")
    req = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(quant=studies)))
    now, tf = 1797033601000, Timeframe.H1
    monkeypatch.setattr(quant_routes.time, "time", lambda: now / 1000)
    plan = dict(id="b" * 64, side=side, kind="market", multiple=2, entry=100,
                stop=100 - sign * 2, targets=[100 + sign * 4], reasons=[])
    symbol = "BTC/USDT:USDT"
    receipt = "a" * 64
    packet = dict(id=receipt, symbol=symbol, timeframe="1h", asOf=now - tf.ms - 1000,
                  regime="neutral", best=plan, candidates=[plan], chosen=None,
                  policy={"minRR": 1.5, "maxCost": 15}, hash="d" * 64)

    def save(tier):
        row = quant_routes.JournalSnapshot(id=receipt, symbol=symbol, timeframe=tf,
            captured=now, body=dict(packet, tier=tier, verdict=tier))
        quant_routes.save_snapshot(req, row)

    with pytest.raises(HTTPException):
        save("Evidence-qualified")
    save(paper.DISCRETIONARY)
    with pytest.raises(HTTPException):
        paper.record(studies, receipt, plan["id"], now + 60000)
    key = paper.record(studies, receipt, plan["id"], now)["id"]
    group = paper.results(studies)["tiers"][paper.DISCRETIONARY]
    assert group["logged"] == group["observations"] == 1
    doc = record_json.loads(paper.pending(studies, group["nextDue"] + 1)[0]["dossier"])
    bars = Bars(doc["start"] + np.arange(48) * tf.ms,
                *[np.full(48, x, dtype=float) for x in (100, 101, 99, 100, 1)])
    bars.o[0] = plan["stop"]
    assert not paper.resolve_manual(doc, bars, tf, [])["acted"]
    bars.o[0] = 100
    if sign > 0:
        bars.h[2] = 105
    else:
        bars.l[2] = 95
    result = paper.resolve_manual(doc, bars, tf, [])
    assert result["gross_r"] == 2
    assert result["net_r"] == pytest.approx(2 - .0012 * (100 + plan["targets"][0]) / 2)
    paper.finish(studies, key, result, group["nextDue"])
    groups = paper.results(studies)["tiers"]
    assert groups[paper.DISCRETIONARY]["comparable"] == 1
    assert groups["Evidence-qualified"]["logged"] == 0
