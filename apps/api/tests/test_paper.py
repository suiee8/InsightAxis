from types import SimpleNamespace

import numpy as np
import pytest

from insightaxis_api.ledger import service
from insightaxis_api.ledger.edge import FORWARD_VALIDATED, REPLAY_VALIDATED, UNVALIDATED, ApprovedHoldout
from insightaxis_api.ledger.paper import paper_report, replay_reference
from insightaxis_api.ledger.resolve import first_bar_open
from insightaxis_api.ledger.risk import DAY_MS
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

FP = "abcde00000000001"
REPLAY_FP = "abcde00000000002"
NOW = 1_797_811_200_000
MARKET = {"venue": "binance", "symbol": "BTC/USDT", "timeframe": "1m"}


def holdout(**overrides):
    data = {
        "split": "untouched_final_holdout",
        "approval_reference": "fixture",
        "fingerprint": FP,
        "markets": {"binance/BTC/USDT/1m", "binance/ETH/USDT/1m", "binance/SOL/USDT/1m"},
        "trades": 300,
        "assets": 3,
        "regimes": 2,
        "mean_r": 0.2,
        "mean_r_95": [0.0, 0.3],
        "dsr": 0.95,
        "declared_trials": 21,
        "mean_r_2x_cost": 0.01,
        "positive_assets": 2,
        "paper_start_ms": NOW,
        "fee_bps": 10,
        "slippage_bps": 2,
    }
    return ApprovedHoldout.model_validate(data | overrides)


@pytest.mark.parametrize(
    "failure",
    [
        {"trades": 299},
        {"assets": 2},
        {"regimes": 1},
        {"mean_r": 0},
        {"mean_r_95": [-0.001, 0.3]},
        {"dsr": 0.949},
        {"mean_r_2x_cost": 0},
        {"positive_assets": 1},
    ],
)
def test_each_holdout_condition_is_required(failure):
    assert holdout(**failure).status([]) == UNVALIDATED


def test_forward_requires_one_hundred_comparable_live_outcomes_inside_holdout_interval():
    resolved = dict(
        MARKET,
        engine_fingerprint=FP,
        created_at=NOW + 1,
        status="resolved",
        net_r=0.25,
        fee_bps=10,
        slippage_bps=2,
    )
    wrong_fee = dict(resolved, fee_bps=11)
    assert holdout().status([resolved] * 99 + [wrong_fee]) == REPLAY_VALIDATED
    assert holdout().status([resolved] * 100) == FORWARD_VALIDATED
    assert holdout().status([dict(resolved, net_r=0.31)] * 100) == REPLAY_VALIDATED


def test_drift_records_first_crossing_and_projects_replay_at_paper_sizes():
    ref = replay_reference([0.2] * 30)
    rows = [
        {
            "verdict_id": str(i),
            "status": "resolved",
            "exit_ts": i,
            "created_at": i,
            "net_r": -0.5,
            "gross_risk": 0.004,
        }
        for i in range(31)
    ]
    report = paper_report(rows, None, approved_reference=ref)
    assert report["drift"] == {"trade": 30, "mean_r": -0.5, "direction": "below"}
    assert report["curve"][-1]["paper"] == pytest.approx(0.998**31)
    assert report["curve"][-1]["expected"] == pytest.approx(1.0008**31)


class History:
    async def get(self, venue, symbol, timeframe, *, limit, since=None, end=None):
        if timeframe == Timeframe.D1:
            closes = 100 * np.cumprod(1 + np.resize([0.03, -0.02, 0.01], limit))
            ts = NOW - DAY_MS * np.arange(limit, 0, -1)
            bars = Bars(ts, closes, closes, closes, closes, np.ones(limit))
        else:
            assert end == since + (limit - 1) * timeframe.ms
            bars = Bars.from_rows([[since, 100, 107, 99, 105, 5]])
        return SimpleNamespace(bars=bars, stale=False, fetched_at=NOW)


async def test_live_enrollment_is_idempotent_and_resolves_once_after_costs(monkeypatch):
    monkeypatch.setattr(service.time, "time", lambda: NOW / 1000)
    store = LedgerStore(":memory:")
    ledger = service.LedgerService(store, None, lambda: History())
    prior_id = store.add_run(
        dict(
            MARKET,
            fingerprint=REPLAY_FP,
            agent_version="1",
            fee_bps=10,
            slippage_bps=2,
            first_ts=1,
            last_ts=2,
            split_ts=2,
            decisions=100,
            summary={"out": {"paper_reference": replay_reference([0.2] * 30)}},
        ),
        [],
    )
    monkeypatch.setattr(service.time, "time", lambda: (NOW + 1000) / 1000)
    verdict = dict(
        MARKET,
        id="live",
        source="engine",
        engineFingerprint=FP,
        paperReferenceFingerprint=REPLAY_FP,
        createdAt=NOW + 1000,
        bias="long",
        packetHash="p",
        plan={"side": "long", "entry": 100, "stop": 95, "targets": [105], "rr": [1]},
    )
    try:
        ledger.add_verdict(verdict)
        assert await ledger.enroll_paper(verdict["id"]) is None
        assert await ledger.enroll_paper(verdict["id"]) is None
        assert len(store.paper_positions()) == 1
        assert store.paper_positions()[0]["replay_id"] == prior_id
        assert ledger.verdict_status(verdict) == UNVALIDATED
        ledger.holdout = holdout(fingerprint=REPLAY_FP)
        assert ledger.verdict_status(verdict) == UNVALIDATED
        monkeypatch.setattr(service.time, "time", lambda: (NOW + 120_000) / 1000)
        assert (await ledger.resolve_open())["resolved"] == 1
        assert (await ledger.resolve_open())["resolved"] == 0
        resolved = store.paper_positions()[0]
        assert resolved["exit_ts"] == first_bar_open(verdict["createdAt"], Timeframe.M1.ms)
        assert resolved["net_r"] == pytest.approx(1 - 0.0012 * (100 + 105) / 5)
        assert ledger.forward_report(prior_id)["resolved"] == 1
    finally:
        store.close()


@pytest.mark.parametrize("first_high", [103, 107])
async def test_paper_resolution_only_depends_on_bars_before_the_exit(monkeypatch, first_high):
    class GappedHistory(History):
        async def get(self, venue, symbol, timeframe, *, limit, since=None, end=None):
            if since is None:
                return await super().get(venue, symbol, timeframe, limit=limit)
            assert end == since + (limit - 1) * timeframe.ms
            bars = Bars.from_rows(
                [[since, 100, first_high, 99, 102, 5], [since + 120_000, 102, 107, 99, 106, 5]]
            )
            return SimpleNamespace(bars=bars, stale=False, fetched_at=NOW + 240_000)

    monkeypatch.setattr(service.time, "time", lambda: NOW / 1000)
    store = LedgerStore(":memory:")
    try:
        ledger = service.LedgerService(store, None, GappedHistory)
        ledger.add_verdict(
            dict(
                MARKET,
                id="gap",
                source="engine",
                engineFingerprint=FP,
                createdAt=NOW,
                bias="long",
                packetHash="p",
                plan={"side": "long", "entry": 100, "stop": 95, "targets": [105], "rr": [1]},
            )
        )
        assert await ledger.enroll_paper("gap") is None
        report = await ledger.resolve_open()
        row = store.ledger_row("gap")
        assert row["bars_seen"] == 1
        if first_high >= 105:
            assert report["resolved"] == 1 and row["status"] == "resolved"
        else:
            assert report["errors"] == 1 and row["status"] == "open"
            assert "complete candles" in row["paper_note"]
    finally:
        store.close()
