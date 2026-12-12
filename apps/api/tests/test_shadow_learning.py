from __future__ import annotations

import json
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from insightaxis_api.ai.store import AiStore
from insightaxis_api.feed_integrity import HOLDOUT_END_MS
from insightaxis_api.ledger import shadow_governance
from insightaxis_api.ledger.post_trade_review import review_facts, validate_review
from insightaxis_api.ledger.shadow_policy import HORIZON, STUDY_HASH, TF, compare_plans, comparison, policies
from insightaxis_api.ledger.shadow_worker import resolve_shadow
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.market_scope import MARKETS
from insightaxis_api.store import Bars

START = HOLDOUT_END_MS + 7 * HORIZON
ENGINE = "a" * 16
STUDY = {"id": "test-study", "engine": ENGINE, "policies": policies(ENGINE), "protocol_sha256": STUDY_HASH}
PLAN = {"side": "long", "entry": 100.0, "stop": 98.0, "target1": 104.0, "invalidation": None}


def capture(store, now, start, regimes):
    for regime in regimes:
        job = store.claim_shadow(STUDY, MARKETS, start - TF.ms, now)
        row = store.shadow_claim(job["id"], job["lease"], now)
        decision = compare_plans(PLAN, {"regime": regime}) | {
            "confidence": 0.65, "atr_percentile": 27, "probability": 0.6, "quality": "on_time",
        }
        assert store.finish_shadow(row, now, start, True, decision)


async def test_real_runner_resolves_both_paper_arms_on_all_four_market_types():
    store = LedgerStore(":memory:")
    capture(store, START - TF.ms + 2000, START, ["long", "short", "long", "short"])
    assert store.claim_shadow(STUDY, MARKETS, START - TF.ms, START) is None
    seen = []

    class Feed:
        def __init__(self):
            self.providers = {"binance": SimpleNamespace(paper_funding=paper_funding)}

        async def get(self, venue, symbol, tf, *, since, end, limit):
            seen.append(symbol)
            assert (tf, since, end, limit) == (TF, START, START + HORIZON - TF.ms, 48)
            return SimpleNamespace(stale=False, bars=Bars.from_rows([
                (START + i * TF.ms, 100.0, 105.0, 99.0, 104.0, 10.0) for i in range(limit)
            ]))

    await resolve_shadow(store, Feed(), lambda: (START + HORIZON + 20_000) / 1000)
    expected = {market["symbol"] for market in MARKETS}
    assert set(seen) == expected
    rows = store.shadow_rows(STUDY["id"])
    assert all(row["result"]["champion"]["exit"] == "tp" for row in rows)
    assert sum(row["result"]["challenger"]["acted"] for row in rows) == 2
    result = comparison(rows, 2)
    assert result["n"] == 4 and set(result["assets"]) == expected
    assert "mean_r" not in result
    store.close()


async def paper_funding(symbol, start, end):
    assert ":" in symbol
    return [(start + TF.ms, 0.001, 100.0)]


def test_local_promotion_requires_exact_owner_file_and_cannot_repeat_in_quarter(tmp_path, monkeypatch):
    store = LedgerStore(":memory:")
    now = int(datetime(2026, 12, 12, tzinfo=UTC).timestamp() * 1000)
    capture(store, START - TF.ms + 2000, START, ["long"])
    policy = STUDY["policies"]
    evidence = {"gates": {"sample": True}, "promotion": None, "manifest": STUDY,
                "study_id": STUDY["id"], "evaluation_sha256": "e" * 64}
    monkeypatch.setattr(shadow_governance, "evidence", lambda _: evidence)
    monkeypatch.setattr(shadow_governance, "_window_band", lambda _: [-0.2, 0.4])
    assert not shadow_governance.promote(store, tmp_path, now)[0]
    approval = {"study_id": STUDY["id"], "previous": policy["champion"], "candidate": policy["challenger"],
                "rollback": policy["champion"], "protocol_sha256": STUDY_HASH,
                "evaluation_sha256": "e" * 64, "approved_at_ms": now - 1000}
    path = tmp_path / "LEARNING_PROMOTION_APPROVED"
    path.write_text(json.dumps(approval | {"rollback": "unrelated"}), encoding="utf8")
    assert not shadow_governance.promote(store, tmp_path, now)[0]
    path.write_text(json.dumps(approval), encoding="utf8")
    assert shadow_governance.promote(store, tmp_path, now)[0]
    assert store.shadow_study()["promotion"]["candidate"] == policy["challenger"]
    assert not shadow_governance.promote(store, tmp_path, now + 100)[0]
    store.close()


def test_rollback_uses_a_complete_post_promotion_window_and_restores_previous_pointer():
    store = LedgerStore(":memory:")
    capture(store, START - TF.ms, START, ["long"])
    previous, candidate = STUDY["policies"].values()
    promotion = {"activated_at": START, "rollback_95": [-0.25, 0.25], "candidate": candidate,
                 "previous": previous, "approval_sha256": "approval"}
    assert store.promote_shadow(STUDY["id"], START, 0, "approval", promotion)
    for i in range(30):
        when = START + (i + 1) * HORIZON
        capture(store, when, when, ["long"])
        row = next(row for row in store.shadow_rows(STUDY["id"]) if row["starts_at"] == when)
        loss = {"acted": True, "net_r": -1, "stress_r": -1.1, "funding_r": 0, "exit": "sl"}
        store.resolve_shadow(row["id"], 0, {"champion": loss, "challenger": loss})
        shadow_governance.monitor(store, when + HORIZON)
        if i < 29:
            assert store.shadow_study()["promotion"] is not None
    assert store.shadow_study()["promotion"] is None
    event = next(row for row in store.shadow_events(STUDY["id"]) if row["kind"] == "rollback")
    assert event["body"]["to"] == previous and event["body"]["n"] == 30
    store.close()


def test_review_has_an_atomic_daily_monthly_budget_and_rejects_invented_numbers():
    store = AiStore(":memory:")
    assert store.reserve_review("2026-12-01", "p", 16_000)
    assert not store.reserve_review("2026-12-01", "p", 1)
    store.settle_review("2026-12-01", "p", 16_000, {"in": 2000, "out": 1000})
    assert store.reserve_review("2026-12-01", "p", 13_000)
    for day in (2, 3, 4):
        assert store.reserve_review(f"2026-12-{day:02}", "p", 16_000)
    assert not store.reserve_review("2026-12-05", "p", 1)
    assert store.reserve_review("2027-01-01", "p", 1)
    body = {"observations": ["real"], "hypotheses": []}
    assert validate_review(json.dumps(body), {"real": 3})["cited_facts"] == {"real": 3}
    with pytest.raises(ValueError):
        validate_review(json.dumps(body | {"estimated_return": 99}), {"real": 3})
    with pytest.raises(ValueError):
        validate_review(json.dumps(body | {"observations": ["95% profit"]}), {"real": 3})
    store.close()


def test_review_excludes_strings_and_private_receipt_fields():
    receipt = {"analysis": {"symbol": MARKETS[0]["symbol"], "createdAt": START, "private_path": "internal"},
               "stream": "paper", "packet": {"facts": [
                   {"id": "atr.14", "value": 2}, {"id": "notes", "value": "private context"},
                   {"id": "api_key", "value": 12345},
               ]}, "features": {}}
    result = review_facts([{"dossier": receipt, "outcome": {"net_r": 2}}], {
        "groups": [], "week_ended_at": START, "completed_loss_reviews": 1,
    })
    assert result["trade_1_inputs"] == {"atr.14": 2}
    assert "private" not in json.dumps(result)


def test_drift_detects_both_return_and_feature_shift_and_keeps_probability_sample_explicit():
    rows = []
    for i in range(60):
        value = (-0.2 if i % 2 == 0 else 0.2) if i < 30 else -2
        decision = {"confidence": 0.2 if i < 30 else 0.95, "atr_percentile": 20, "probability": None}
        arm = {"acted": True, "net_r": value, "funding_r": 0, "exit": "sl"}
        rows.append({"id": str(i), "symbol": "BTC/USDT", "starts_at": START + i * HORIZON, "eligible": True,
                     "result": {"champion": arm, "challenger": arm}, "decision": decision, "detail": None})
    result = shadow_governance.drift(rows)
    assert result["net_r"]["status"] == "alert"
    assert result["features"]["confidence"]["status"] == "alert"
    assert result["calibration"]["status"] == "collecting_probabilities"
