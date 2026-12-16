"""Verdict ledger: auto-resolution rules, calibration and the Strong gate, comparison, and the HTTP flow."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import numpy as np
import pytest

from insightaxis_api.config import Settings
from insightaxis_api.ledger.feedback import REVIEW_VERSION, cohort_review, review_path
from insightaxis_api.ledger.resolve import HORIZON_BARS, resolve_plan
from insightaxis_api.ledger.stats import (
    MIN_PROVEN,
    MIN_SAMPLES,
    calibration,
    comparison,
    strong_gate,
    summarize,
    wilson,
)
from insightaxis_api.main import create_app
from insightaxis_api.store import Bars, CandleStore

from .conftest import AUTH, MIN, T_NOW, FakeProvider
from .signed_client import TestClient

TF = MIN


def bars(rows: list[tuple[float, float, float, float]], t0: int = 0) -> dict[str, np.ndarray]:
    """rows are (open, high, low, close), one per minute starting at t0."""
    a = np.array(rows, dtype=float)
    return {"ts": t0 + np.arange(len(rows)) * TF, "o": a[:, 0], "h": a[:, 1], "low": a[:, 2], "c": a[:, 3]}


def run(
    rows, *, side="long", entry=100.0, stop=95.0, target=110.0, inv=None, created=0, horizon=HORIZON_BARS
):
    b = bars(rows)
    return resolve_plan(
        side=side,
        entry=entry,
        stop=stop,
        target1=target,
        invalidation=inv,
        created_at=created,
        tf_ms=TF,
        ts=b["ts"],
        o=b["o"],
        h=b["h"],
        low=b["low"],
        c=b["c"],
        horizon_bars=horizon,
    )


class TestResolve:
    def test_target_hit(self) -> None:
        r = run([(100, 104, 99, 103), (103, 111, 102, 110)])
        assert (r.outcome, r.exit_price, r.exit_ts, r.r, r.ambiguous) == ("tp", 110.0, TF, 2.0, False)

    def test_stop_hit_and_r(self) -> None:
        r = run([(100, 101, 94, 96)])
        assert (r.outcome, r.exit_price, r.r) == ("sl", 95.0, -1.0)

    def test_stop_and_target_in_one_bar_is_a_stop_and_flagged(self) -> None:
        r = run([(100, 112, 94, 100)])
        assert (r.outcome, r.ambiguous) == ("sl", True)

    def test_gap_through_the_stop_fills_at_the_open(self) -> None:
        r = run([(90, 92, 88, 91)])
        assert r.outcome == "sl" and r.exit_price == 90.0 and r.r == pytest.approx(-2.0)

    def test_invalidation_needs_a_close_beyond_the_level(self) -> None:
        wick_only = run([(100, 101, 97, 99), (99, 100, 96.5, 99.5)], inv=98.0)
        assert wick_only.outcome is None  # the low went under 98 but nothing closed under it
        r = run([(100, 101, 97, 99), (99, 100, 96.5, 97.0)], inv=98.0)
        assert (r.outcome, r.exit_price, r.exit_ts) == ("invalidated", 97.0, TF)
        assert r.r == pytest.approx(-0.6)

    def test_stop_beats_invalidation_in_the_same_bar(self) -> None:
        assert run([(100, 101, 94, 96)], inv=98.0).outcome == "sl"

    def test_expiry_exits_at_the_close_of_the_last_bar_of_the_horizon(self) -> None:
        rows = [(100, 101, 99, 100 + 0.1 * i) for i in range(10)]
        r = run(rows, horizon=5)
        assert r.outcome == "expired" and r.exit_ts == 4 * TF and r.exit_price == pytest.approx(100.4)
        assert r.r == pytest.approx(0.4 / 5)
        assert r.bars_seen == 5

    def test_not_enough_bars_stays_open(self) -> None:
        r = run([(100, 101, 99, 100)] * 3, horizon=5)
        assert r.outcome is None and r.bars_seen == 3

    def test_no_lookahead_bars_before_the_verdict_are_ignored(self) -> None:
        # Bar 0 opened before the verdict and spiked through the stop. It must not decide the plan.
        rows = [(100, 101, 80, 100), (100, 101, 99, 100), (100, 111, 99, 110)]
        r = run(
            rows, created=TF // 2
        )  # created in the middle of bar 0, so bar 1 is the first one that counts
        assert r.outcome == "tp" and r.exit_ts == 2 * TF and r.bars_seen == 2

    def test_a_verdict_made_exactly_at_a_bar_open_counts_that_bar(self) -> None:
        r = run([(100, 101, 94, 96)], created=0)
        assert r.outcome == "sl"

    def test_short_plans_mirror_long_ones(self) -> None:
        tp = run([(100, 101, 89, 90)], side="short", entry=100, stop=105, target=90)
        assert (tp.outcome, tp.exit_price, tp.r) == ("tp", 90.0, 2.0)
        sl = run([(100, 106, 99, 104)], side="short", entry=100, stop=105, target=90)
        assert (sl.outcome, sl.exit_price, sl.r) == ("sl", 105.0, -1.0)
        inv = run([(100, 103, 99, 102.5)], side="short", entry=100, stop=105, target=90, inv=102.0)
        assert inv.outcome == "invalidated" and inv.r == pytest.approx(-0.5)

    def test_bad_plans_are_refused(self) -> None:
        for kw in ({"stop": 100.0}, {"stop": 105.0}, {"target": 99.0}):
            with pytest.raises(ValueError, match="stop|target|opposite"):
                run([(100, 101, 99, 100)], **kw)


class TestStats:
    def test_forward_review_uses_only_prior_non_overlapping_outcomes(self) -> None:
        count = 2 * MIN_SAMPLES
        examples = [
            {"created_at": i * 4 * TF, "exit_ts": (i * 4 + 1) * TF,
             "resolved_at": (i * 4 + 2) * TF, "review_net_r": -1.0}
            for i in reversed(range(count))
        ]
        cutoff = count * 4 * TF
        overlapping = examples[0] | {"created_at": cutoff - TF, "exit_ts": cutoff, "review_net_r": 100.0}
        late = examples[0] | {"resolved_at": cutoff + TF, "review_net_r": 100.0}
        assert cohort_review([overlapping, late, *examples], cutoff, TF) == {
            "version": REVIEW_VERSION, "sampleCount": count, "needed": count,
            "status": "caution", "earlierMeanR": -1.0, "laterMeanR": -1.0,
        }
        assert cohort_review(examples[:-1], cutoff, TF)["status"] == "collecting"
        assert cohort_review([examples[0] | {"review_net_r": 60.0}, *examples[1:]], cutoff, TF)["status"] == "observing"

    def test_stop_review_excludes_unknown_intrabar_excursions(self) -> None:
        candles = [(100, 102, 98, 101), (101, 109, 70, 102)]
        series = Bars.from_rows([[i * TF, *ohlc, 12] for i, ohlc in enumerate(candles)])
        review = review_path({"entry": 100.0, "stop": 95.0, "side": "long"}, series, run(candles))
        assert review["review_reason"] == "sl"
        assert review["mfe_r"] == pytest.approx(0.4)
        assert review["mae_r"] == pytest.approx(-1.0)
        assert review["review_net_r"] < -1
        assert review["observed_close"] == 102

    def test_wilson_known_values(self) -> None:
        lo, hi = wilson(5, 10)
        assert (lo, hi) == (pytest.approx(0.2366, abs=1e-3), pytest.approx(0.7634, abs=1e-3))
        assert wilson(0, 0) == (0.0, 1.0)
        lo, hi = wilson(100, 100)
        assert hi == pytest.approx(1.0) and lo > 0.96

    def test_below_the_minimum_only_the_count_is_shown(self) -> None:
        s = summarize([1.0] * (MIN_SAMPLES - 1))
        assert s == {"n": MIN_SAMPLES - 1, "status": "insufficient data", "needed": MIN_SAMPLES}
        assert "win_rate" not in s and "mean_r" not in s

    def test_at_the_minimum_rates_appear(self) -> None:
        s = summarize([2.0] * 12 + [-1.0] * 18)
        assert s["status"] == "ok" and s["wins"] == 12 and s["win_rate"] == pytest.approx(0.4)
        assert s["mean_r"] == pytest.approx((24 - 18) / 30)
        assert s["win_rate_ci"][0] < 0.4 < s["win_rate_ci"][1]

    @staticmethod
    def rows(level: str, rs: list[float]) -> list[dict[str, Any]]:
        return [
            {"verdict_id": f"{level}{i}", "status": "resolved", "r": r, "confidence": level}
            for i, r in enumerate(rs)
        ]

    def test_calibration_buckets_and_open_rows(self) -> None:
        rows = [
            *self.rows("high", [1.0] * 3),
            *self.rows("medium", [-1.0] * 40),
            {"verdict_id": "o", "status": "open", "r": None, "confidence": "high"},
        ]
        c = calibration(rows)
        assert c["resolved"] == 43 and c["open"] == 1
        assert c["buckets"]["high"]["status"] == "insufficient data"
        assert c["buckets"]["medium"]["status"] == "ok" and c["buckets"]["low"]["n"] == 0
        assert c["strong_gate"]["open"] is False and "insufficient data" in c["strong_gate"]["reason"]

    def test_strong_stays_locked_without_proof_and_opens_with_it(self) -> None:
        rng = np.random.default_rng(1)

        def b(level: str, p: float, n: int) -> dict[str, Any]:
            rs = [2.0 if x < p else -1.0 for x in rng.random(n)]
            return calibration(self.rows(level, rs))["buckets"][level]

        med = b("medium", 0.35, 60)
        # Same win rate as medium: not proven better.
        same = {"high": b("high", 0.35, MIN_PROVEN), "medium": med}
        assert strong_gate(same)["open"] is False
        # Clearly better, and positive expectancy after R.
        better = {"high": b("high", 0.62, MIN_PROVEN * 2), "medium": med}
        g = strong_gate(better)
        assert g["open"] is True, g
        # Better win rate but losing money: still locked.
        rs = [0.3 if x < 0.7 else -1.0 for x in rng.random(MIN_PROVEN * 2)]
        poor = {"high": calibration(self.rows("high", rs))["buckets"]["high"], "medium": med}
        assert strong_gate(poor)["open"] is False
        # Too few high verdicts, whatever they did.
        few = {
            "high": calibration(self.rows("high", [2.0] * (MIN_PROVEN - 1)))["buckets"]["high"],
            "medium": med,
        }
        assert strong_gate(few)["open"] is False

    def test_comparison_counts_attempts_failures_and_validation(self) -> None:
        v = [
            {
                "id": "a",
                "source": "model",
                "provider": {"label": "Groq", "model": "m1"},
                "plan": {"side": "long"},
                "validation": {"retried": True},
                "attempts": [{"provider": "Groq", "model": "m1", "ok": True, "ms": 100}],
            },
            {
                "id": "b",
                "source": "engine",
                "provider": None,
                "plan": None,
                "validation": {"retried": True},
                "attempts": [
                    {"provider": "Groq", "model": "m1", "ok": False, "ms": 50},
                    {"provider": "Mistral", "model": "m2", "ok": True, "ms": 300},
                ],
            },
            {
                "id": "c",
                "source": "engine",
                "provider": None,
                "plan": None,
                "validation": {"retried": False},
                "attempts": [],
            },
        ]
        rows = [{"verdict_id": "a", "status": "resolved", "r": 2.0}]
        out = {(r["provider"], r["model"]): r for r in comparison(rows, v)}
        g = out[("Groq", "m1")]
        assert (
            g["verdicts"],
            g["with_plan"],
            g["calls"],
            g["call_failures"],
            g["retried"],
            g["mean_ms"],
        ) == (1, 1, 2, 1, 1, 75)
        assert g["outcomes"]["status"] == "insufficient data" and g["outcomes"]["n"] == 1
        m = out[("Mistral", "m2")]
        assert m["validation_failures"] == 1 and m["calls"] == 1
        assert out[("Engine only", "")]["verdicts"] == 2


# ---- HTTP flow ------------------------------------------------------------------------------------------


@pytest.fixture
def lc(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    with TestClient(app, headers=AUTH) as c:
        yield c


def verdict(
    vid: str,
    created: int,
    *,
    side: str | None = "long",
    entry: float = 100.0,
    stop: float = 90.0,
    t1: float = 110.0,
    inv=None,
    confidence: str = "medium",
    provider: dict | None = None,
    source: str = "model",
) -> dict[str, Any]:
    plan = (
        None
        if side is None
        else {
            "side": side,
            "entry": entry,
            "stop": stop,
            "invalidation": inv,
            "targets": [t1, t1 + 10],
            "rr": [abs(t1 - entry) / abs(entry - stop), 3.0],
            "basis": [],
        }
    )
    return {
        "id": vid,
        "createdAt": created,
        "symbol": "BTC/USDT",
        "venue": "binance",
        "timeframe": "1m",
        "source": source,
        "provider": provider,
        "bias": side or "neutral",
        "confidence": confidence,
        "packetHash": "a" * 64,
        "plan": plan,
        "attempts": [],
        "validation": {"retried": False},
    }


def fake_bar(t: int) -> tuple[float, float, float, float]:
    row = FakeProvider().bar(t)
    return row[1], row[2], row[3], row[4]


class TestHttp:
    def test_engine_verdict_records_snapshot_and_forward_context_on_retry(self, lc: TestClient) -> None:
        snapshot = {"version": 1, "lastClosedPrice": 100}
        body = verdict("recorded", T_NOW - 3 * MIN, source="engine") | {
            "analysisSnapshot": snapshot, "setup": "breakout", "engineFingerprint": "f" * 16,
        }
        saved = lc.post("/api/v1/verdicts", json=body)
        assert saved.status_code == 201
        assert saved.json()["forwardReview"]["status"] == "collecting"
        assert lc.post("/api/v1/verdicts", json=body | {"analysisSnapshot": {"version": 2}}).status_code == 201
        assert lc.get("/api/v1/verdicts/recorded").json()["analysisSnapshot"] == snapshot
        assert "analysisSnapshot" not in lc.get("/api/v1/verdicts").json()["verdicts"][0]

    def test_saving_a_verdict_creates_a_ledger_row(self, lc: TestClient) -> None:
        assert lc.post("/api/v1/verdicts", json=verdict("v1", T_NOW - 3 * MIN)).status_code == 201
        assert lc.post("/api/v1/verdicts", json=verdict("v2", T_NOW - 3 * MIN, side=None)).status_code == 201
        rows = {r["verdict_id"]: r for r in lc.get("/api/v1/ledger").json()["rows"]}
        assert (
            rows["v1"]["status"] == "open"
            and rows["v1"]["side"] == "long"
            and rows["v1"]["horizon_bars"] == HORIZON_BARS
        )
        assert rows["v2"]["status"] == "no_plan"
        assert [r["verdict_id"] for r in lc.get("/api/v1/ledger?status=open").json()["rows"]] == ["v1"]

    def test_a_target_is_resolved_from_the_bars_that_followed(self, lc: TestClient) -> None:
        created = T_NOW - 20 * MIN
        first = -(-created // MIN) * MIN
        # Independent expectation: walk the same synthetic bars here and find the first one that reaches the target.
        entry = fake_bar(first)[3]
        target = entry + 4.5
        expect_t = next(t for t in range(first, T_NOW, MIN) if fake_bar(t)[1] >= target)
        lc.post("/api/v1/verdicts", json=verdict("tp1", created, entry=entry, stop=entry - 50, t1=target))
        out = lc.post("/api/v1/ledger/resolve").json()
        assert out["resolved"] == 1 and out["errors"] == 0
        row = lc.get("/api/v1/ledger").json()["rows"][0]
        assert row["status"] == "resolved" and row["outcome"] == "tp" and row["exit_ts"] == expect_t
        assert row["exit_price"] == pytest.approx(target) and row["r"] == pytest.approx(4.5 / 50)
        assert row["review_reason"] == "tp" and row["review_version"] == REVIEW_VERSION
        assert row["observed_close"] == pytest.approx(fake_bar(expect_t)[3])
        # Resolved rows are not checked again.
        assert lc.post("/api/v1/ledger/resolve").json()["checked"] == 0

    def test_a_stop_a_short_and_an_expiry(self, lc: TestClient) -> None:
        created = T_NOW - 120 * MIN
        first = -(-created // MIN) * MIN
        entry = fake_bar(first)[3]
        # A short on rising prices hits its stop.
        stop = entry + 6
        expect_t = next(t for t in range(first, T_NOW, MIN) if fake_bar(t)[1] >= stop)
        lc.post(
            "/api/v1/verdicts",
            json=verdict("s1", created, side="short", entry=entry, stop=stop, t1=entry - 40),
        )
        # A long with a far target and a far stop runs out its 48 bars.
        lc.post(
            "/api/v1/verdicts", json=verdict("e1", created, entry=entry, stop=entry - 900, t1=entry + 900)
        )
        lc.post("/api/v1/ledger/resolve")
        rows = {r["verdict_id"]: r for r in lc.get("/api/v1/ledger").json()["rows"]}
        assert (
            rows["s1"]["outcome"] == "sl"
            and rows["s1"]["exit_ts"] == expect_t
            and rows["s1"]["r"] == pytest.approx(-1.0)
        )
        assert rows["e1"]["outcome"] == "expired" and rows["e1"]["bars_seen"] == HORIZON_BARS
        last = first + (HORIZON_BARS - 1) * MIN
        assert rows["e1"]["exit_ts"] == last and rows["e1"]["exit_price"] == pytest.approx(fake_bar(last)[3])

    def test_a_young_verdict_stays_open(self, lc: TestClient) -> None:
        lc.post("/api/v1/verdicts", json=verdict("y", T_NOW - 2 * MIN, entry=100, stop=1, t1=10_000))
        out = lc.post("/api/v1/ledger/resolve").json()
        assert out["checked"] == 1 and out["resolved"] == 0
        assert lc.get("/api/v1/ledger").json()["rows"][0]["status"] == "open"

    def test_calibration_says_insufficient_data_and_strong_is_locked(self, lc: TestClient) -> None:
        for i in range(3):
            lc.post(
                "/api/v1/verdicts",
                json=verdict(f"c{i}", T_NOW - 30 * MIN, entry=100, stop=1, t1=100.5 + i, confidence="high"),
            )
        lc.post("/api/v1/ledger/resolve")
        c = lc.get("/api/v1/ledger/calibration").json()
        assert c["resolved"] >= 1 and c["min_samples"] == MIN_SAMPLES
        assert (
            c["buckets"]["high"]["status"] == "insufficient data" and "win_rate" not in c["buckets"]["high"]
        )
        assert c["strong_gate"]["open"] is False

    def test_comparison_by_provider(self, lc: TestClient) -> None:
        p = {"id": "p", "label": "Groq", "preset": "groq", "model": "llama"}
        lc.post("/api/v1/verdicts", json=verdict("m1", T_NOW - 3 * MIN, provider=p))
        lc.post("/api/v1/verdicts", json=verdict("m2", T_NOW - 3 * MIN, side=None, source="engine"))
        rows = {(r["provider"], r["model"]): r for r in lc.get("/api/v1/ledger/comparison").json()["rows"]}
        assert rows[("Groq", "llama")]["verdicts"] == 1 and rows[("Engine only", "")]["verdicts"] == 1

    def test_foreign_origin_cannot_trigger_resolution(self, lc: TestClient) -> None:
        assert (
            lc.post("/api/v1/ledger/resolve", headers={"origin": "https://evil.example"}).status_code == 403
        )

    def test_a_plan_with_the_stop_on_the_wrong_side_is_recorded_without_a_plan(self, lc: TestClient) -> None:
        lc.post("/api/v1/verdicts", json=verdict("bad", T_NOW - 3 * MIN, entry=100, stop=105, t1=110))
        assert lc.get("/api/v1/ledger").json()["rows"][0]["status"] == "no_plan"


def test_collection_annotations_preserve_verdict_provenance(client):
    store = client.app.state.ledger.store
    row = {
        "verdict_id": "annotated-verdict",
        "created_at": 1234,
        "symbol": "BTC/USDT",
        "venue": "binance",
        "timeframe": "4h",
        "bias": "neutral",
        "confidence": "low",
        "source": "engine",
        "packet_hash": "original-packet",
        "horizon_bars": 48,
        "status": "no_plan",
    }
    store.add_ledger(row)
    endpoint = "/api/v1/ledger/annotated-verdict/annotation"
    new = {"tags": ["  setup  ", "setup", "  "], "notes": "Review, then check the data."}
    client.signed_by_default = False
    assert client.put(endpoint, json=new).status_code == 401
    response = client.put(endpoint, headers=AUTH, json=new)
    assert response.json() == {"tags": ["setup"], "notes": new["notes"]}
    included = client.get("/api/v1/ledger", headers=AUTH).json()["rows"][0]
    assert included["annotation"] == response.json()
    assert included["packet_hash"] == row["packet_hash"]
    assert included["verdict_id"] == row["verdict_id"]
