from insightaxis_api.feed_integrity import HOLDOUT_END_MS
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

from .conftest import AUTH

MARKET = {"venue": "binance", "symbol": "BTC/USDT", "timeframe": "1m"}


def test_catchup_persists_across_restart_and_never_counts_as_a_live_trade(client):
    path = "/api/v1/evidence/paper/watch"
    client.signed_by_default = False  # Only requests with explicit fixture credentials are signed.
    assert client.post(path, json=MARKET | {"enabled": True}).status_code == 401
    result = client.post(path, headers=AUTH, json=MARKET | {"enabled": True})
    assert result.status_code == 200
    started = result.json()["started_at"]
    store = client.app.state.ledger.store
    watch = store.paper_watch(tuple(MARKET.values()))
    assert watch is not None
    step = Timeframe.M1.ms
    now = watch["last_bar"] + 4 * step + 11_000
    claim = store.claim_paper_watch(now)
    assert claim is not None
    assert store.claim_paper_watch(now) is None
    assert not store.finish_paper_watch(claim["lease_id"], claim["bar"], "missing", None)
    store.add_ledger(
        MARKET
        | {
            "verdict_id": "actual-saved-verdict",
            "created_at": now,
            "bias": "neutral",
            "confidence": "low",
            "source": "engine",
            "packet_hash": "fixture",
            "horizon_bars": 48,
            "status": "no_plan",
        }
    )
    cache = client.app.state.store
    cache.upsert(
        *MARKET.values(),
        Bars.from_rows(
            [
                (claim["bar"] - step, 100, 101, 99, 100, 10, 5),
                (claim["bar"], 100, 101, 99, 100, 10, 5),
            ]
        ),
    )
    assert (
        client.post(
            "/api/v1/evidence/paper/finish",
            headers=AUTH,
            json={"lease_id": claim["lease_id"], "bar": claim["bar"], "verdict_id": "actual-saved-verdict"},
        ).status_code
        == 200
    )
    assert not store.finish_paper_watch(claim["lease_id"], claim["bar"], "actual-saved-verdict", None)

    stats = client.get("/api/v1/evidence/stats", params=MARKET, headers=AUTH).json()
    assert stats["tracking"]["last_kind"] == "catch_up"
    assert stats["tracking"]["missed_bars"] == 2
    assert stats["tracking"]["catch_up_rows"] == 1
    import sqlite3

    with sqlite3.connect(client.app.state.settings.data_dir / "ledger.sqlite") as reopened:
        assert reopened.execute("SELECT bar,kind FROM paper_catchup").fetchall() == [
            (claim["bar"] - step, "catch_up")
        ]
    assert stats["tracking"]["started_at"] == started
    assert stats["tracking"]["elapsed_ms"] >= 0
    assert stats["paper"]["resolved"] == 0
    paused = client.post(path, headers=AUTH, json=MARKET | {"enabled": False}).json()
    assert paused["elapsed_ms"] is None
    assert paused["started_at"] == started


def test_paper_warmup_rejects_reads_into_the_holdout(client, fake, monkeypatch):
    monkeypatch.setattr("insightaxis_api.routes.now_ms", lambda: HOLDOUT_END_MS + Timeframe.H4.ms)
    r = client.get("/api/v1/candles", params=MARKET | {"paper_live": True, "limit": 1000, "timeframe": "4h"})
    assert r.status_code == 422
    assert "sealed holdout" in r.json()["detail"]
    assert not fake.range_calls
    assert not fake.latest_calls
