"""Backtest engine: hand-computed fills, costs, timing, no lookahead, walk-forward, and the HTTP route."""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np
import pytest

from insightaxis_api import provenance
from insightaxis_api.backtest import routes as backtest_routes
from insightaxis_api.backtest.engine import max_drawdown, metrics, simulate
from insightaxis_api.backtest.strategies import STRATEGIES, signal
from insightaxis_api.backtest.walkforward import MAX_COMBOS, grid_combos, walk_forward
from insightaxis_api.config import Settings
from insightaxis_api.evidence_archive import ArchiveUnavailable
from insightaxis_api.main import create_app
from insightaxis_api.store import Bars, CandleStore

from .conftest import AUTH, FakeProvider
from .signed_client import TestClient


def sim(o, c, t, fee=0.0, slip=0.0):
    return simulate(
        np.array(o, float), np.array(c, float), np.array(t, np.int8), fee_bps=fee, slippage_bps=slip
    )


class TestEngine:
    def test_fills_are_at_the_next_open_with_costs_moved_against_you(self) -> None:
        # Signal long after bar 0, flat after bar 1: buy at open[1], sell at open[2].
        o = [100, 100, 110, 120, 130]
        c = [100, 105, 112, 125, 128]
        fee, slip = 10.0, 5.0
        r = sim(o, c, [1, 0, 0, 0, 0], fee, slip)
        t = r.trades.row(0, named=True)
        assert (t["entry_bar"], t["exit_bar"], t["side"]) == (1, 2, 1)
        assert t["entry_fill"] == pytest.approx(100 * 1.0005) and t["exit_fill"] == pytest.approx(
            110 * 0.9995
        )
        f = 0.001
        expected = (1 - f) * (110 * 0.9995) / (100 * 1.0005) * (1 - f)
        assert t["ret"] == pytest.approx(expected - 1)
        assert r.equity[-1] == pytest.approx(expected)
        assert r.equity[1] == pytest.approx(
            (1 - f) * 105 / (100 * 1.0005)
        )  # marked on the close of the entry bar
        assert list(r.position) == [0, 1, 0, 0, 0]

    def test_a_signal_is_never_executed_on_its_own_bar(self) -> None:
        r = sim([100, 101, 102, 103], [100, 101, 102, 103], [0, 0, 1, 0])
        assert r.trades.height == 1 and r.trades["entry_bar"][0] == 3
        # The last bar's signal can never be traded: there is no next open.
        assert sim([100, 101, 102], [100, 101, 102], [0, 0, 1]).trades.height == 0

    def test_short_positions_gain_when_price_falls(self) -> None:
        r = sim([100, 100, 90, 80], [100, 95, 85, 80], [-1, -1, 0, 0])
        assert r.trades["side"][0] == -1
        assert (r.trades["entry_bar"][0], r.trades["exit_bar"][0]) == (1, 3)
        assert r.trades["ret"][0] == pytest.approx(1 - 80 / 100)  # short at 100, buy back at 80
        assert r.equity[-1] == pytest.approx(1.2)

    def test_a_flip_pays_two_fees_and_makes_two_trades(self) -> None:
        r = sim([100, 100, 100, 100], [100, 100, 100, 100], [1, -1, 0, 0], fee=10.0)
        assert r.trades.height == 2 and list(r.trades["side"]) == [1, -1]
        # Flat prices: the whole result is fees, four fills.
        assert r.equity[-1] == pytest.approx((1 - 0.001) ** 4)  # open, flip (two fills), close: four fills

    def test_an_open_position_is_closed_at_the_last_close_with_costs(self) -> None:
        r = sim([100, 100, 100], [100, 100, 110], [1, 1, 1], fee=10.0, slip=10.0)
        assert r.trades.height == 1 and r.trades["exit_bar"][0] == 2
        exit_fill = 110 * 0.999
        assert r.trades["exit_fill"][0] == pytest.approx(exit_fill)
        assert r.equity[-1] == pytest.approx(
            (1 - 0.001) * (110 / (100 * 1.001)) * (exit_fill / 110) * (1 - 0.001)
        )

    def test_always_long_with_no_costs_equals_buy_and_hold_from_the_first_open(self) -> None:
        rng = np.random.default_rng(3)
        c = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, 300)))
        o = np.concatenate([[c[0]], c[:-1]])
        r = sim(o, c, np.ones(300))
        assert r.equity[-1] == pytest.approx(c[-1] / o[1])

    def test_costs_only_ever_reduce_the_result(self) -> None:
        rng = np.random.default_rng(4)
        c = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, 400)))
        o = np.concatenate([[c[0]], c[:-1]])
        t = signal("ema_cross", {"o": o, "h": c, "l": c, "c": c}, {"fast": 5, "slow": 20}, True)
        ends = [sim(o, c, t, fee=f, slip=s).equity[-1] for f, s in [(0, 0), (5, 0), (5, 5), (20, 10)]]
        assert ends == sorted(ends, reverse=True) and ends[0] > ends[-1]

    def test_metrics(self) -> None:
        r = sim([100, 100, 110, 110, 99], [100, 105, 110, 100, 99], [1, 0, 1, 0, 0])
        m = metrics(r, bars_per_year=365)
        assert m["trades"] == r.trades.height and 0 <= m["exposure"] <= 1
        assert max_drawdown(np.array([1.0, 1.2, 0.9, 1.0])) == pytest.approx(0.25)
        wins = r.trades.filter(r.trades["ret"] > 0).height
        assert m["win_rate"] == pytest.approx(wins / r.trades.height)

    def test_bad_input_is_refused(self) -> None:
        with pytest.raises(ValueError, match="same length"):
            simulate(np.ones(5), np.ones(4), np.zeros(5), fee_bps=0, slippage_bps=0)
        with pytest.raises(ValueError, match="positive"):
            simulate(np.array([1.0, -1.0]), np.ones(2), np.zeros(2), fee_bps=0, slippage_bps=0)
        with pytest.raises(ValueError, match="bps"):
            simulate(np.ones(3), np.ones(3), np.zeros(3), fee_bps=900, slippage_bps=0)


def market(n: int = 700, seed: int = 11) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(rng.normal(0.0002, 0.012, n) + 0.01 * np.sin(np.arange(n) / 30)))
    o = np.concatenate([[c[0]], c[:-1]])
    spread = np.abs(rng.normal(0, 0.004, n)) * c
    return {"o": o, "h": np.maximum(o, c) + spread, "l": np.minimum(o, c) - spread, "c": c}


PARAMS = {
    "ema_cross": {"fast": 7, "slow": 30},
    "rsi_reversion": {"period": 10, "low_level": 35, "high_level": 65},
    "donchian": {"entry": 25, "exit": 12},
    "supertrend": {"period": 8, "mult": 2.5},
}


class TestNoLookahead:
    @pytest.mark.parametrize("sid", list(STRATEGIES))
    @pytest.mark.parametrize("short", [False, True])
    def test_a_signal_on_a_prefix_equals_the_prefix_of_the_signal(self, sid: str, short: bool) -> None:
        m = market()
        full = signal(sid, m, PARAMS[sid], short)
        for k in (60, 150, 333, 520):
            pre = signal(sid, {key: v[:k] for key, v in m.items()}, PARAMS[sid], short)
            assert np.array_equal(pre, full[:k]), (sid, k)

    @pytest.mark.parametrize("sid", list(STRATEGIES))
    def test_changing_the_future_does_not_change_the_past(self, sid: str) -> None:
        m = market()
        a = signal(sid, m, PARAMS[sid], True)
        k = 400
        m2 = {key: v.copy() for key, v in m.items()}
        rng = np.random.default_rng(9)
        for key in ("o", "h", "l", "c"):
            m2[key][k:] *= rng.uniform(0.5, 1.5, len(m2[key]) - k)
        b = signal(sid, m2, PARAMS[sid], True)
        assert np.array_equal(a[:k], b[:k])
        # And so the account's equity up to k is identical.
        ra, rb = (
            simulate(m["o"], m["c"], a, fee_bps=5, slippage_bps=2),
            simulate(m2["o"], m2["c"], b, fee_bps=5, slippage_bps=2),
        )
        assert np.allclose(ra.equity[:k], rb.equity[:k])

    def test_every_strategy_trades_on_this_market(self) -> None:
        m = market()
        for sid in STRATEGIES:
            assert (
                simulate(
                    m["o"], m["c"], signal(sid, m, PARAMS[sid], True), fee_bps=5, slippage_bps=2
                ).trades.height
                > 3
            ), sid

    def test_parameter_limits(self) -> None:
        m = market()
        with pytest.raises(ValueError, match="fast must be smaller"):
            signal("ema_cross", m, {"fast": 30, "slow": 10}, False)
        with pytest.raises(ValueError, match="between"):
            signal("rsi_reversion", m, {"period": 1}, False)


class TestWalkForward:
    GRID = {"fast": [5, 9, 13], "slow": [21, 34, 55]}
    KW = {
        "train": 250,
        "test": 100,
        "by": "total_return",
        "allow_short": False,
        "fee_bps": 5.0,
        "slippage_bps": 2.0,
        "tf_ms": 3_600_000,
    }

    def test_empty_grid_dimension_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="empty parameter grid"):
            grid_combos("ema_cross", {"fast": [], "slow": [21]})

    def test_unselected_fold_stays_flat(self) -> None:
        bars = market(350)
        for key in ("o", "h", "l", "c"):
            bars[key][:250] = 100
            bars[key][250:] = np.arange(100) + 101
        result = walk_forward(bars, "ema_cross", self.GRID, **self.KW)
        assert not result["folds"][0]["selected"]
        assert result["folds"][0]["params"] == {}
        assert result["oos"]["trades"] == 0
        assert result["oos"]["exposure"] == 0
        with pytest.raises(ValueError, match="no valid parameter"):
            walk_forward(bars, "ema_cross", {"fast": [30], "slow": [10]}, **self.KW)

    def test_folds_are_ordered_and_never_overlap_in_test(self) -> None:
        r = walk_forward(market(900), "ema_cross", self.GRID, **self.KW)
        folds = r["folds"]
        assert len(folds) == (900 - 350) // 100 + 1
        tests = [tuple(f["test"]) for f in folds]
        assert all(f["train"][1] + 1 == f["test"][0] for f in folds)
        assert all(a[1] < b[0] for a, b in zip(tests, tests[1:], strict=False))
        assert (
            r["combos"] == 9
            and len(r["oos_equity"]) == 1 + len(folds) * 99
            and len(r["oos_index"]) == len(r["oos_equity"])
        )
        assert r["oos"]["trades"] == sum(f["test_metrics"]["trades"] for f in folds)

    def test_parameters_are_chosen_without_seeing_the_test_window(self) -> None:
        m = market(900)
        base = walk_forward(m, "ema_cross", self.GRID, **self.KW)
        last_train_end = base["folds"][-1]["train"][1]
        m2 = {k: v.copy() for k, v in m.items()}
        rng = np.random.default_rng(5)
        for k in ("o", "h", "l", "c"):
            m2[k][last_train_end + 1 :] *= rng.uniform(0.6, 1.4, len(m2[k]) - last_train_end - 1)
        again = walk_forward(m2, "ema_cross", self.GRID, **self.KW)
        assert [f["params"] for f in again["folds"]] == [f["params"] for f in base["folds"]]
        assert [f["train_score"] for f in again["folds"]] == [f["train_score"] for f in base["folds"]]
        # Earlier folds are untouched too, test results included.
        assert again["folds"][0]["test_metrics"] == base["folds"][0]["test_metrics"]
        assert again["folds"][-1]["test_metrics"] != base["folds"][-1]["test_metrics"]

    def test_the_selected_params_are_the_best_on_train(self) -> None:
        m = market(900)
        # Guarantee several completed EMA cycles so the trade-count gate is exercised.
        for key in ("o", "h", "l", "c"):
            m[key] *= 1 + 0.10 * np.sin(np.arange(900) * 2 * np.pi / 28)
        r = walk_forward(m, "ema_cross", self.GRID, **self.KW)
        f = r["folds"][1]
        assert f["selected"]
        a, b = f["train"]
        win = {k: v[a : b + 1] for k, v in m.items()}
        scores = {}
        for p in grid_combos("ema_cross", self.GRID):
            res = simulate(win["o"], win["c"], signal("ema_cross", win, p, False), fee_bps=5, slippage_bps=2)
            mm = metrics(res, bars_per_year=1)
            scores[(p["fast"], p["slow"])] = mm["total_return"] if mm["trades"] >= 5 else -np.inf
        best = max(scores.values())
        assert (f["params"]["fast"], f["params"]["slow"]) in [k for k, v in scores.items() if v == best]

    def test_limits_and_errors(self) -> None:
        with pytest.raises(ValueError, match="at most"):
            grid_combos("ema_cross", {"fast": list(range(2, 22)), "slow": list(range(30, 50))})
        assert MAX_COMBOS == 300
        with pytest.raises(ValueError, match="unknown parameters"):
            grid_combos("ema_cross", {"nope": [1]})
        with pytest.raises(ValueError, match="not enough bars"):
            walk_forward(market(300), "ema_cross", self.GRID, **{**self.KW, "train": 280, "test": 100})
        with pytest.raises(ValueError, match="score must be"):
            walk_forward(market(900), "ema_cross", self.GRID, **{**self.KW, "by": "vibes"})


class BacktestArchiveFixture:
    def read(self, venue, symbol, tf, limit):
        if venue != "binance":
            raise ArchiveUnavailable("unavailable market")
        prices = market(limit)
        times = np.arange(limit) * tf.ms + 1_700_006_400_000
        return Bars(times, prices["o"], prices["h"], prices["l"], prices["c"], np.ones(limit)), "a" * 64


@pytest.fixture
def bc(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"))
    with TestClient(app, headers=AUTH) as c:
        app.state.archive = BacktestArchiveFixture()
        yield c


class TestRoute:
    BODY = {
        "venue": "binance",
        "symbol": "BTC/USDT",
        "timeframe": "4h",
        "bars": 400,
        "strategy": "ema_cross",
        "params": {"fast": 5, "slow": 20},
    }

    def test_catalogue(self, bc: TestClient) -> None:
        j = bc.get("/api/v1/backtest/strategies").json()
        assert {s["id"] for s in j["strategies"]} == set(STRATEGIES) and j["defaults"]["fee_bps"] == 10.0

    def test_single_run_reports_costs_and_next_open_execution(self, bc: TestClient) -> None:
        j = bc.post("/api/v1/backtest", json=self.BODY).json()
        assert j["mode"] == "single" and j["costs"]["execution"] == "next bar open"
        assert j["costs"]["fee_bps_per_side"] == 10.0 and j["data"]["bars"] == 400
        proof = bc.get(f"/api/v1/ledger/run-provenance/{j['id']}").json()
        assert proof["kind"] == "backtest" and proof["provenance"] == j["provenance"]
        assert j["provenance"]["random_seed"] == 104729 and len(j["provenance"]["data_sha256"]) == 64
        assert j["edge_status"] == "Unvalidated"
        assert j["metrics"]["trades"] > 0 and len(j["equity"]) <= 800 and j["equity"][0]["v"] == 1.0
        t = j["trades"][0]
        assert t["entry_t"] < t["exit_t"]
        stats = bc.get(f"/api/v1/stats/generic-backtest?run_id={j['id']}")
        assert stats.status_code == 200
        saved = stats.json()
        assert saved["population"]["population_id"] == j["id"]
        assert saved["cost_basis"] == "net-of-costs"
        assert saved["performance"] == j["shared_performance"]
        assert saved["performance"]["trade_count"] == j["metrics"]["trades"]
        assert saved["performance"]["max_drawdown"]["value"] == pytest.approx(j["metrics"]["max_drawdown"])
        assert saved["performance"]["sharpe"]["interval_95"] is not None
        assert saved["performance"]["average_market_exposure"]["value"] == pytest.approx(j["metrics"]["exposure"])
        assert bc.get("/api/v1/stats/generic-backtest?run_id=missing-run").status_code == 404

    def test_winning_only_run_is_json_serializable(self, bc: TestClient, monkeypatch) -> None:
        def winning_only(arrays, *args, **kwargs):
            prices = np.linspace(100, 120, len(arrays["c"]))
            result = sim(prices, prices, np.ones(len(prices)))
            return result, metrics(result, bars_per_year=365)

        monkeypatch.setattr(backtest_routes, "run_single", winning_only)
        response = bc.post("/api/v1/backtest", json=self.BODY)
        assert response.status_code == 200
        stats = response.json()["metrics"]
        assert stats["profit_factor"] is None and stats["profit_factor_reason"] == "no losing trades"

    def test_requires_revision_and_rejects_unknown_parameters(self, bc: TestClient, monkeypatch) -> None:
        typo = bc.post("/api/v1/backtest", json={**self.BODY, "params": {"fasst": 5}})
        assert typo.status_code == 422 and "fasst" in typo.json()["detail"]
        monkeypatch.setattr(provenance, "code_commit", lambda: None)
        unstamped = bc.post("/api/v1/backtest", json=self.BODY)
        assert unstamped.status_code == 503 and "IA_CODE_COMMIT" in unstamped.json()["detail"]

    def test_higher_costs_lower_the_result(self, bc: TestClient) -> None:
        lo = bc.post("/api/v1/backtest", json={**self.BODY, "fee_bps": 0, "slippage_bps": 0}).json()[
            "metrics"
        ]["total_return"]
        hi = bc.post("/api/v1/backtest", json={**self.BODY, "fee_bps": 50, "slippage_bps": 20}).json()[
            "metrics"
        ]["total_return"]
        assert hi < lo

    def test_walk_forward_run(self, bc: TestClient) -> None:
        body = {
            **self.BODY,
            "walk_forward": {
                "train": 200,
                "test": 100,
                "score": "total_return",
                "grid": {"fast": [5, 9], "slow": [20, 40]},
            },
        }
        j = bc.post("/api/v1/backtest", json=body).json()
        assert j["mode"] == "walk_forward" and len(j["folds"]) == (400 - 300) // 100 + 1
        assert len(j["fold_times"]) == len(j["folds"]) and j["oos"]["trades"] >= 0
        assert all(f["train"][1] + 1 == f["test"][0] for f in j["folds"])
        assert j["shared_performance"]["trade_count"] == j["oos"]["trades"]
        assert j["shared_performance"]["average_market_exposure"]["value"] == pytest.approx(j["oos"]["exposure"])

    def test_errors(self, bc: TestClient) -> None:
        post = bc.post
        assert post("/api/v1/backtest", json={**self.BODY, "strategy": "nope"}).status_code == 422
        assert post("/api/v1/backtest", json={**self.BODY, "venue": "kraken"}).status_code == 404
        assert (
            post("/api/v1/backtest", json={**self.BODY, "params": {"fast": 50, "slow": 10}}).status_code
            == 422
        )
        assert post("/api/v1/backtest", json={**self.BODY, "fee_bps": 900}).status_code == 422
        assert post("/api/v1/backtest", json={**self.BODY, "bars": 50}).status_code == 422
        assert post("/api/v1/backtest", json={**self.BODY, "surprise": 1}).status_code == 422
        big = {"fast": [float(x) for x in range(2, 22)], "slow": [float(x) for x in range(30, 50)]}
        assert (
            post(
                "/api/v1/backtest",
                json={**self.BODY, "walk_forward": {"train": 200, "test": 100, "grid": big}},
            ).status_code
            == 422
        )
