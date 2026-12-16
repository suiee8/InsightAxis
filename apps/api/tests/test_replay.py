"""Replay resolution (non-overlap, costs, 70/30 split, open at end), run storage and stats,
live breakdowns, the
calibration curve, and the ledger column migration."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from insightaxis_api.config import Settings
from insightaxis_api.evidence_archive import ARCHIVE_BARS, ArchiveUnavailable, epoch_ms
from insightaxis_api.ledger.replay import band_of, cost_r, resolve_decisions, summarize_run
from insightaxis_api.ledger.replay_routes import ARCHIVE_FINGERPRINT
from insightaxis_api.ledger.stats import MIN_SAMPLES, breakdown, curve, score_band
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.main import create_app
from insightaxis_api.store import Bars, CandleStore
from insightaxis_api.timeframes import Timeframe

from .conftest import AUTH, MIN, FakeProvider
from .signed_client import Anonymous, TestClient

TF = MIN


def ramp(n: int, start: float = 100.0) -> dict[str, np.ndarray]:
    """A price that rises 1 per bar; each bar spans close - 1 to close + 1."""
    c = start + np.arange(n, dtype=float)
    return {"ts": np.arange(n) * TF, "o": c - 0.5, "h": c + 1, "low": c - 1, "c": c}


def dec(
    k: int,
    *,
    side: str | None = "long",
    entry: float | None = None,
    stop_dist: float = 50,
    tp_dist: float = 3.5,
    setup: str = "trend continuation",
    score: float = 50,
    bias: str | None = None,
) -> dict[str, Any]:
    e = 100.0 + k if entry is None else entry
    plan = None
    if side == "long":
        plan = {
            "side": "long",
            "entry": e,
            "stop": e - stop_dist,
            "target1": e + tp_dist,
            "rr1": tp_dist / stop_dist,
            "invalidation": None,
        }
    elif side == "short":
        plan = {
            "side": "short",
            "entry": e,
            "stop": e + stop_dist,
            "target1": e - tp_dist,
            "rr1": tp_dist / stop_dist,
            "invalidation": None,
        }
    return {
        "barT": k * TF,
        "createdAt": (k + 1) * TF,
        "bias": bias or (side or "neutral"),
        "confidence": "medium",
        "confidenceScore": score,
        "setup": setup if side else "none",
        "pattern": "none",
        "waveType": "impulse",
        "plan": plan,
    }


def run(ds: list[dict[str, Any]], n: int = 400, fee: float = 0.0, slip: float = 0.0) -> dict[str, Any]:
    b = ramp(n)
    return resolve_decisions(
        ds, ts=b["ts"], o=b["o"], h=b["h"], low=b["low"], c=b["c"], tf_ms=TF, fee_bps=fee, slippage_bps=slip
    )


class TestResolution:
    def test_a_long_reaches_its_target_on_the_expected_bar(self) -> None:
        out = run([dec(10)])
        t = out["trades"][0]
        # Decision at bar 10 (close 110), made at the close:
        # bar 11 high 112, bar 12 high 113, bar 13 high 114 >= 113.5.
        assert (t["outcome"], t["exit_ts"], t["r_gross"]) == ("tp", 13 * TF, pytest.approx(3.5 / 50))

    def test_trades_do_not_overlap(self) -> None:
        ds = [dec(k) for k in range(10, 20)]  # one decision per bar, each would take 3 bars to resolve
        out = run(ds)
        taken = [t["created_at"] // TF - 1 for t in out["trades"]]
        assert taken == [10, 13, 16, 19]  # next decision at the close of the exit bar
        assert (
            out["counts"]["in"]["skipped_overlap"] + out["counts"].get("out", {}).get("skipped_overlap", 0)
            == 6
        )

    def test_costs_are_charged_on_both_legs_in_r(self) -> None:
        out = run([dec(10)], fee=10, slip=2)
        t = out["trades"][0]
        want = cost_r(110, 113.5, 60, 10, 2)
        assert want == pytest.approx(12 / 10_000 * (110 + 113.5) / 50)
        assert t["cost_r"] == pytest.approx(want)
        assert t["r"] == pytest.approx(3.5 / 50 - want)

    def test_a_short_into_a_rising_market_is_stopped(self) -> None:
        t = run([dec(10, side="short", stop_dist=3)])["trades"][0]
        assert t["outcome"] == "sl" and t["r_gross"] == pytest.approx(-1.0)

    def test_the_last_30_percent_of_the_span_is_out_of_sample(self) -> None:
        ds = [dec(k, side=None) for k in range(0, 101)]  # decisions at closes 1..101 minutes
        out = run(ds)
        assert out["split_at"] == 1 * TF + int(100 * TF * (1 - 0.3))
        n_in, n_out = out["counts"]["in"]["decisions"], out["counts"]["out"]["decisions"]
        assert n_in + n_out == 101 and n_out in (30, 31)  # the newest 30% of the span, by time
        assert all((d["createdAt"] >= out["split_at"]) == (k >= 101 - n_out) for k, d in enumerate(ds))

    def test_a_plan_open_at_the_end_is_left_out_and_blocks_later_ones(self) -> None:
        ds = [dec(390, tp_dist=500), dec(395)]
        out = run(ds, n=400)
        assert out["trades"] == [] and out["open_at_end"] == 1

    def test_neutral_decisions_are_counted_not_traded(self) -> None:
        out = run([dec(5, side=None), dec(6, side=None, bias="no_trade"), dec(7)])
        both = [out["counts"]["in"], out["counts"]["out"]]
        total = lambda k: sum(c.get(k, 0) for c in both)  # noqa: E731
        assert (
            total("neutral") == 1
            and total("no_trade") == 1
            and total("with_plan") == 1
            and len(out["trades"]) == 1
        )

    def test_bands(self) -> None:
        assert [band_of(x) for x in (0, 19.9, 20, 63, 80, 100)] == [
            "0-20",
            "0-20",
            "20-40",
            "60-80",
            "80-100",
            "80-100",
        ]
        assert score_band(None) == "unscored"


class TestSummary:
    def test_segments_are_separate_and_small_groups_say_insufficient_data(self) -> None:
        ds = [dec(k, setup="trend continuation" if k % 2 else "liquidity sweep") for k in range(10, 390)]
        s = summarize_run(run(ds, n=400))
        assert s["in"]["trades"] > 0 and s["out"]["trades"] > 0
        assert s["in"]["trades"] + s["out"]["trades"] == len(run(ds, n=400)["trades"])
        for seg in ("in", "out"):
            for g in s[seg]["by_setup"].values():
                assert (g["status"] == "ok") == (g["n"] >= MIN_SAMPLES)
        assert s["out"]["overall"]["n"] == s["out"]["trades"]


# ---- HTTP -----------------------------------------------------------------------------------------------


ARCHIVE_END = epoch_ms(date(2025, 3, 1))
H4 = Timeframe.H4.ms
ARCHIVE_FIRST = ARCHIVE_END - ARCHIVE_BARS * H4


class ReplayArchiveFixture:
    def read(self, venue, symbol, tf, limit):
        if venue != "binance":
            raise ArchiveUnavailable("unavailable market")
        times = range(ARCHIVE_END - (ARCHIVE_BARS if limit is None else limit) * tf.ms, ARCHIVE_END, tf.ms)
        rows = []
        for t in times:
            c = 100 + (t - ARCHIVE_FIRST) // tf.ms
            rows.append((t, c - 0.5, c + 1, c - 1, c, 10, 5))
        return Bars.from_rows(rows), "a" * 64


@pytest.fixture
def rc(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    with TestClient(app, headers=AUTH) as c:
        app.state.archive = ReplayArchiveFixture()
        yield c


def http_decisions(n: int) -> list[dict[str, Any]]:
    base = ARCHIVE_END - n * H4
    out = []
    for i in range(n):
        bar_t = base + i * H4
        e = 100 + (bar_t - ARCHIVE_FIRST) // H4
        out.append(
            {
                "barT": bar_t,
                "createdAt": bar_t + H4,
                "bias": "long",
                "confidence": "medium",
                "confidenceScore": 40 + (i % 3) * 20,
                "setup": "trend continuation",
                "pattern": "none",
                "waveType": "impulse",
                "plan": {
                    "side": "long",
                    "entry": e,
                    "stop": e - 50,
                    "target1": e + 3.5,
                    "rr1": 0.07,
                    "invalidation": None,
                },
            }
        )
    return out


BODY = {
    "venue": "binance",
    "symbol": "BTC/USDT",
    "timeframe": "4h",
    "fee_bps": 10,
    "slippage_bps": 2,
    "fingerprint": "0123456789abcdef",
    "agent_version": "1.0.0",
    "archive_receipt_sha256": "a" * 64,
    "higher_receipts": {"1d": "a" * 64},
}


class TestHttp:
    def test_bounded_smoke_runs_stay_saved_but_outside_default_stats(self, rc: TestClient) -> None:
        r = rc.post("/api/v1/replay/runs", json={**BODY, "decisions": http_decisions(300)})
        assert r.status_code == 201, r.text
        j = r.json()
        s = j["summary"]
        assert s["label"] == "bounded smoke run" and s["engine"]["fingerprint"] == "0123456789abcdef"
        assert s["costs"] == {"fee_bps_per_side": 10, "slippage_bps_per_side": 2}
        proof = rc.get(f"/api/v1/ledger/run-provenance/{j['id']}").json()
        assert proof["kind"] == "replay" and proof["provenance"] == s["provenance"]
        assert s["provenance"]["random_seed"] == 104729
        assert s["edge_status"] == "Unvalidated"
        assert j["trades"] == s["in"]["trades"] + s["out"]["trades"] > 0
        # The fake series rises 1 per bar, so every long reaches +3.5 on its third bar;
        # costs make R slightly lower.
        sample = rc.get(f"/api/v1/replay/runs/{j['id']}").json()["trades_sample"]
        assert all(t["outcome"] == "tp" and t["bars"] == 3 for t in sample)
        assert all(t["r"] < t["r_gross"] for t in sample)
        listed = rc.get("/api/v1/replay/runs?symbol=BTC/USDT").json()["runs"]
        assert listed[0]["id"] == j["id"]
        assert not rc.get(
            "/api/v1/replay/stats", params={k: BODY[k] for k in ("venue", "symbol", "timeframe")}
        ).json()["available"]

    def test_stats_for_the_verdict_card(self, rc: TestClient) -> None:
        assert rc.get("/api/v1/replay/stats?venue=binance&symbol=BTC/USDT&timeframe=4h").json() == {
            "available": False,
            "reason": "no replay of this market and timeframe yet",
        }
        full = BODY | {
            "full_window": True,
            "fingerprint": ARCHIVE_FINGERPRINT,
            "decision_input_sha256": "a" * 64,
            "decision_code_commit": "b" * 40,
        }
        incomplete = rc.post("/api/v1/replay/runs", json=full | {"decisions": http_decisions(280)})
        assert incomplete.status_code == 422
        complete = rc.post("/api/v1/replay/runs", json=full | {"decisions": http_decisions(281)})
        assert complete.status_code == 201, complete.text
        retry = rc.post("/api/v1/replay/runs", json=full | {"decisions": http_decisions(281)})
        assert retry.json()["id"] == complete.json()["id"]
        s = rc.get(
            "/api/v1/replay/stats?venue=binance&symbol=BTC/USDT&timeframe=4h&setup=trend%20continuation&score=45"
        ).json()
        assert s["available"] and s["label"] == "replayed" and s["band"] == "40-60"
        assert set(s) >= {"out", "in", "fingerprint", "split_ts", "min_samples"}
        assert s["out"]["overall"]["n"] == s["out"]["trades"]
        assert rc.get("/api/v1/ledger/breakdown?by=setup").json()["groups"] == {}
        curve = rc.get("/api/v1/ledger/calibration").json()["curve"]
        assert all(b["status"] == "insufficient data" for b in curve)
        if s["out"]["setup"]:
            assert s["out"]["setup"]["n"] <= s["out"]["trades"]

    def test_validation_auth_and_origin(self, rc: TestClient, settings: Settings) -> None:
        assert (
            rc.post(
                "/api/v1/replay/runs", json={**BODY, "fingerprint": "nope", "decisions": http_decisions(3)}
            ).status_code
            == 422
        )
        assert rc.post("/api/v1/replay/runs", json={**BODY, "decisions": []}).status_code == 422
        bad = http_decisions(1)
        bad[0]["confidenceScore"] = 140
        assert rc.post("/api/v1/replay/runs", json={**BODY, "decisions": bad}).status_code == 422
        assert rc.post(
            "/api/v1/replay/runs", json={**BODY, "venue": "kraken", "decisions": http_decisions(3)}
        ).status_code in (404, 422)
        assert (
            rc.post(
                "/api/v1/replay/runs",
                json={**BODY, "decisions": http_decisions(3)},
                headers={"origin": "https://evil.example"},
            ).status_code
            == 403
        )
        with Anonymous(
            create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
        ) as anon:
            assert anon.get("/api/v1/replay/runs").status_code == 401

    def test_live_breakdown_and_curve_endpoints(self, rc: TestClient) -> None:
        j = rc.get("/api/v1/ledger/breakdown?by=setup").json()
        assert j == {"by": "setup", "min_samples": MIN_SAMPLES, "groups": {}}
        assert rc.get("/api/v1/ledger/breakdown?by=nonsense").status_code == 422
        cal = rc.get("/api/v1/ledger/calibration").json()
        assert [b["band"] for b in cal["curve"]] == ["0-20", "20-40", "40-60", "60-80", "80-100"]
        assert all(b["status"] == "insufficient data" for b in cal["curve"])


class TestLiveStats:
    def rows(self, n: int, **kw: Any) -> list[dict[str, Any]]:
        base = {
            "status": "resolved",
            "symbol": "BTC/USDT",
            "venue": "binance",
            "timeframe": "1h",
            "setup": "liquidity sweep",
            "pattern": "none",
            "wave_type": "zigzag",
            "provider_label": None,
            "model": None,
            "confidence_score": 55.0,
            "side": "long",
        }
        return [{**base, **kw, "verdict_id": f"v{i}", "r": 1.0 if i % 2 else -1.0} for i in range(n)]

    def test_breakdown_groups_and_the_sample_rule(self) -> None:
        rows = self.rows(40) + self.rows(5, setup="chart pattern breakout")
        g = breakdown(rows, "setup")["groups"]
        assert g["liquidity sweep"]["status"] == "ok" and g["liquidity sweep"]["n"] == 40
        assert g["chart pattern breakout"] == {"n": 5, "status": "insufficient data", "needed": MIN_SAMPLES}
        assert list(breakdown(rows, "asset")["groups"]) == ["BTC/USDT · binance"]
        assert list(breakdown(rows, "provider")["groups"]) == ["Engine only"]
        assert list(breakdown(rows, "band")["groups"]) == ["40-60"]

    def test_curve_bins_by_score(self) -> None:
        c = {
            b["band"]: b
            for b in curve(self.rows(35, confidence_score=72.0) + self.rows(3, confidence_score=10.0))
        }
        assert (
            c["60-80"]["n"] == 35
            and c["60-80"]["status"] == "ok"
            and c["60-80"]["win_rate"] == pytest.approx(17 / 35)
        )
        assert c["0-20"]["status"] == "insufficient data"


def test_old_ledger_files_get_the_new_columns(tmp_path: Path) -> None:
    p = tmp_path / "ledger.sqlite"
    db = sqlite3.connect(p)
    db.execute(
        "CREATE TABLE ledger (verdict_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,"
        " symbol TEXT NOT NULL, venue TEXT NOT NULL, timeframe TEXT NOT NULL, bias TEXT NOT NULL,"
        " confidence TEXT NOT NULL, source TEXT NOT NULL, provider_label TEXT, model TEXT,"
        " packet_hash TEXT NOT NULL, side TEXT, entry REAL, stop REAL, target1 REAL, rr1 REAL,"
        " invalidation REAL, horizon_bars INTEGER NOT NULL, status TEXT NOT NULL, outcome TEXT,"
        " exit_price REAL, exit_ts INTEGER, r REAL, ambiguous INTEGER NOT NULL DEFAULT 0,"
        " bars_seen INTEGER NOT NULL DEFAULT 0, checked_at INTEGER, resolved_at INTEGER)"
    )
    db.execute(
        "INSERT INTO ledger (verdict_id, created_at, symbol, venue, timeframe, bias, confidence,"
        " source, packet_hash, horizon_bars, status)"
        " VALUES ('old', 1, 'X', 'binance', '1h', 'long', 'low', 'engine', 'h', 48, 'open')"
    )
    db.commit()
    db.close()
    st = LedgerStore(p)
    cols = {r[1] for r in sqlite3.connect(p).execute("PRAGMA table_info(ledger)")}
    assert {"setup", "pattern", "wave_type", "confidence_score"} <= cols
    assert st.ledger_row("old")["setup"] is None  # old rows keep working
    st.close()
