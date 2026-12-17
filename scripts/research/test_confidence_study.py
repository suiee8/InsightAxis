from datetime import date

import numpy as np
import pytest
from confidence_data import OLD, source
from confidence_report import calibration
from confidence_study import COST, choice, proposals, settle, simulate, summarize
from cost_attribution import cost_sensitivity
from quant_archive import INTERVALS

TF = "15m"
STEP = INTERVALS[TF]
P = {
    "side": "long",
    "entry": 100.0,
    "stop": 99.0,
    "target1": 102.0,
    "invalidation": None,
}


def test_compounded_break_even_keeps_funding_and_no_gain_has_no_budget():
    f = {"gross": 0.001, "carry": -0.0002, "cost": 2 * COST}
    out = cost_sensitivity([f, f])
    assert out["net_0bp_pct"] == pytest.approx(100 * (1.0008**2 - 1))
    assert out["breakeven_bp_per_side_compounded"] == pytest.approx(4)
    assert out["net_4bp_pct"] == pytest.approx(0)
    assert out["net_12bp_pct"] < 0
    assert (
        cost_sensitivity([f | {"gross": 0}])["breakeven_bp_per_side_compounded"] is None
    )
    assert cost_sensitivity([])["breakeven_bp_per_side_compounded"] is None


def test_target_calibration_excludes_unknowns_and_preserves_abstentions():
    hit = {"probability": 0.75, "exit": "tp", "ambiguous": False, "uncertain": False}
    miss = hit | {"exit": "sl", "probability": 0.25}
    excluded = [hit | {k: True} for k in ("ambiguous", "uncertain")]
    assert calibration(excluded)["target_brier"] is None
    stats = calibration([hit, miss, hit | {"probability": None}, *excluded])
    assert stats["scored_fills"] == 2
    assert stats["predicted_target_pct"] == stats["observed_target_pct"] == 50
    assert stats["target_brier"] == 0.0625
    with pytest.raises(ValueError):
        calibration([hit | {"probability": 1.1}])


def bars(n):
    return np.array([[i * STEP, 100.0, 100.5, 99.5, 100.0, 2.0, 1.0] for i in range(n)])


def test_sealed_and_wrong_product_rejected_before_loading():
    with pytest.raises(ValueError):
        source("BTCUSDT", (date(2025, 3, 1), date(2025, 4, 1)))
    with pytest.raises(ValueError):
        source("XAUUSDT", OLD)


def test_conservative_stop_first_funding_and_gap():
    data = bars(2)
    data[1, 1:4] = [98.0, 103.0, 97.0]
    r = settle(
        P, data, STEP, [(0, 0.1, 100), (STEP, 0.001, 100), (STEP + 1, -0.01, 100)]
    )
    assert r["exit"] == "sl" and r["ambiguous"] and r["price"] == 98
    assert r["uncertain"] and r["carry"] < 0
    assert r["cost"] / abs(r["gross"]) == pytest.approx(COST * 198 / 2)
    assert r["net"] == pytest.approx(r["gross"] + r["carry"] - r["cost"])
    assert r["stress"] == pytest.approx(r["net"] - r["cost"])
    assert settle(P, data[1:], STEP, []) is None


def test_no_future_features_and_only_mature_memory():
    data = bars(155)
    decisions = [
        {"plan": P, "createdAt": i * STEP, "confidenceScore": 55, "setup": "test"}
        for i in [120, 121, 132, 133]
    ]

    def run():
        return list(proposals("BTCUSDT", TF, {TF: data}, decisions, [], None, 12))

    a = run()
    assert [r["similar"] for r in a] == [0, 0, 0, 1]
    assert a[0]["arms"][0]["result"]["start"] == 121 * STEP
    data[121, 2] = 104
    b = run()
    assert b[0]["arms"][0]["x"] == a[0]["arms"][0]["x"]
    assert b[0]["arms"][0]["result"]["exit"] == "tp"
    assert a[-1]["prior_loss"] > b[-1]["prior_loss"]
    assert len(simulate(a, [(0, None)], "engine")) == 2
    assert len(simulate(a, [(0, None)], "adaptive")) == 0
    assert summarize([])["net_win_pct"] is None


def test_abstention_and_repeated_loss_veto():
    m = {
        "mu": np.zeros(1),
        "sd": np.ones(1),
        "beta": np.array([2.0, 0.0]),
        "platt": [0, 1],
        "mean": 1.0,
        "linear": np.zeros(1),
    }
    row = {"recurring": True, "arms": [{"x": [0.0], "clean": True}]}
    assert choice(row, "confidence", m) == 0
    assert choice(row, "adaptive", m) is None
    assert choice(row, "confidence", m | {"mean": -1}) is None
    assert choice(row, "confidence", m | {"platt": [0, -1]}) is None
    row["arms"][0]["clean"] = False
    assert choice(row, "confidence", m) is None
