from __future__ import annotations

import pytest

from insightaxis_api.feed_integrity import PRE_HOLDOUT_END_MS
from insightaxis_api.ledger.overview import summarize_evidence
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

from .conftest import AUTH

PARAMS = {"venue": "binance", "symbol": "BTC/USDT", "timeframe": "4h"}
PATH = "/api/v1/evidence/stats"


def test_typed_stats_contract_separates_paper_and_pre_holdout_replay(client):
    client.signed_by_default = False  # Only requests with explicit fixture credentials are signed.
    assert client.get(PATH, params=PARAMS).status_code == 401
    request = client.get(PATH, params=PARAMS, headers=AUTH)
    assert request.status_code == 200
    empty = request.json()
    assert empty["replay_id"] is None
    assert empty["replay"]["resolved"] == empty["paper"]["resolved"] == 0
    assert empty["replay"]["sharpe_95"] is None
    assert empty["replay"]["exposure_fraction"] is None

    store = client.app.state.ledger.store
    first = PRE_HOLDOUT_END_MS - 100_000
    run = PARAMS | {
        "fingerprint": "a" * 16,
        "agent_version": "test",
        "fee_bps": 10,
        "slippage_bps": 2,
        "first_ts": first - 10,
        "split_ts": first,
        "last_ts": first + 100,
        "decisions": 35,
        "summary": {
            "pre_holdout": True,
            "archive_verified": True,
            "full_window": True,
            "provenance": {
                "resolution_last_ts": first + 100,
                "code_commit": "a" * 40,
                "data_sha256": "b" * 64,
                "archive_receipt_sha256": "c" * 64,
            },
            "out": {"decisions": {"decisions": 33}},
        },
    }
    trades = [
        {
            "created_at": first + i * 3,
            "exit_ts": first + i * 3 + 1,
            "r": 1.0 if i % 2 else -0.5,
            "net_r": 1.0 if i % 2 else -0.5,
            "segment": "out",
        }
        for i in range(32)
    ]
    run["summary"]["stress"] = {
        "1x": summarize_evidence(trades, first, first + 100, decisions=33).model_dump()
    }
    rid = store.add_run(run, [*trades, trades[0] | {"segment": "in", "r": 99}])
    store.add_run(
        run
        | {
            "last_ts": PRE_HOLDOUT_END_MS,
            "summary": run["summary"]
            | {"provenance": run["summary"]["provenance"] | {"data_sha256": "d" * 64}},
        },
        [],
    )
    store.add_run(run | {"summary": {"pre_holdout": False}}, [])
    actual = client.get(PATH, params=PARAMS, headers=AUTH).json()
    assert actual["replay_id"] == rid
    assert actual["paper"] == empty["paper"]
    stats = actual["replay"]
    assert stats["resolved"] == 32
    assert stats["mean_r"] == 0.25
    assert stats["drawdown_r"] == 0.5
    assert stats["exposure_fraction"] == 0.32
    assert stats["volatility_r"] > 0
    assert stats["sharpe_95"][0] < stats["sharpe"] < stats["sharpe_95"][1]
    assert stats["regime_coverage"] == {"bull": 0, "bear": 0, "sideways": 0, "unknown": 32}


def test_historical_fetch_and_resolution_never_request_holdout(client, fake):
    query = PARAMS | {"pre_holdout": True, "limit": 400}
    r = client.get("/api/v1/candles", params=query)
    assert r.status_code == 422
    assert "No verified Phase 10 store is configured" in r.json()["detail"]
    assert not fake.range_calls
    assert fake.latest_calls == 0

    before = len(fake.range_calls)
    decision = {
        "barT": PRE_HOLDOUT_END_MS - Timeframe.H4.ms,
        "createdAt": PRE_HOLDOUT_END_MS,
        "bias": "neutral",
        "confidence": "low",
        "confidenceScore": 10,
        "setup": "none",
        "pattern": "none",
        "waveType": "none",
    }
    body = PARAMS | {
        "fingerprint": "a" * 16,
        "agent_version": "test",
        "pre_holdout": True,
        "decisions": [decision],
    }
    assert client.post("/api/v1/replay/runs", headers=AUTH, json=body).status_code == 422
    assert client.get("/api/v1/candles", params=query | {"end": PRE_HOLDOUT_END_MS}).status_code == 422
    assert len(fake.range_calls) == before


def test_pool_requires_every_scope_and_live_configuration_is_explicit(client):
    result = client.get("/api/v1/evidence/stats/pool?timeframe=4h", headers=AUTH)
    assert result.status_code == 404
    assert "all matching full-window scopes" in result.json()["detail"]
    assert client.get("/api/v1/evidence/live-venues", headers=AUTH).json() == {"venues": ["binance"]}


@pytest.mark.parametrize("symbol,asset_class,market_type", [
    ("BTC/USDT", "crypto", "spot"),
    ("XAU/USDT:USDT", "commodity", "perp"),
    ("XAG/USDT:USDT", "commodity", "perp"),
])
def test_archive_candles_report_market_type(client, monkeypatch, symbol, asset_class, market_type):
    monkeypatch.setattr(client.app.state.archive, "read", lambda *_: (Bars.empty(), "a" * 64))
    response = client.get("/api/v1/candles", params=PARAMS | {"symbol": symbol, "pre_holdout": True})
    assert response.status_code == 200
    instrument = response.json()["instrument"]
    assert (instrument["asset_class"], instrument["market_type"]) == (asset_class, market_type)
