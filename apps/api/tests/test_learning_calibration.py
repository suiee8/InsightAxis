from __future__ import annotations

import numpy as np
import pytest

from insightaxis_api.feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from insightaxis_api.ledger.dossiers import COST_MODEL
from insightaxis_api.ledger.learning_calibration import (
    DAY_MS,
    CalibrationTrial,
    calibration_report,
    eligible_rows,
)


def test_rejects_sealed_period_before_any_read():
    values = dict(venue="binance", symbol="BTC/USDT", timeframe="4h", stream="replay",
                  engine_fingerprint="a" * 16,
                  start=PRE_HOLDOUT_END_MS - 300 * DAY_MS, fit_end=PRE_HOLDOUT_END_MS - 180 * DAY_MS,
                  calibration_end=PRE_HOLDOUT_END_MS - 90 * DAY_MS, validation_end=PRE_HOLDOUT_END_MS + 1)
    with pytest.raises(ValueError, match="sealed interval"):
        CalibrationTrial(**values)
    with pytest.raises(ValueError, match="sealed interval"):
        CalibrationTrial(**(values | {"stream": "paper"}))


def test_rows_exclude_future_features_overlapping_labels_and_ambiguous_outcomes():
    start = HOLDOUT_END_MS
    end = start + 22 * DAY_MS

    def record(i: int, features_late: bool = False, ambiguous: bool = False):
        t = start + i * DAY_MS
        receipt = {"stream": "paper", "coverage": "captured", "cost_model": COST_MODEL,
                   "cost_at_target_r": 0.2, "features": {"volatility_percentile": 20, "regime": "long"},
                   "analysis": {"confidenceScore": 65, "plan": {"rr": [2], "side": "long"}},
                   "inputs": [{"count": 24, "first": t - DAY_MS, "last": t if features_late else t - DAY_MS,
                               "sha256": "f" * 64, "timeframe": "1d"}]}
        return {"id": str(i), "created_at": t, "dossier_sha256": "1", "outcome_sha256": "2",
                "dossier": receipt,
                "outcome": {"label_available_at": t + 3 * DAY_MS, "net_r": 1.8, "outcome": "tp",
                            "data_quality": "ambiguous_exit_bar" if ambiguous else "closed_ohlcv"}}

    rows = eligible_rows([record(0), record(2), record(3), record(5, features_late=True),
                          record(6, ambiguous=True), record(8), record(21)], start, end)
    assert [row["id"] for row in rows] == ["2", "8"]


def test_calibration_improves_held_out_brier_score_on_known_signal():
    generator = np.random.default_rng(104729)

    def fold(start: int):
        x = generator.uniform(size=1400)
        p = 1 / (1 + np.exp(-8 * (x - 0.5)))
        y = generator.random(len(x)) < p
        return [{"at": (start + i) * DAY_MS, "x": [xi, 0.4, 0.05, 1], "y": int(yi),
                 "net_r": 1.8 if yi else -1.2} for i, (xi, yi) in enumerate(zip(x, y, strict=True))]

    result = calibration_report(fold(0), fold(1410), fold(2820), 1.0)
    assert result["status"] == "offline_only"
    assert result["validation"]["brier"]["mean"] + 0.05 < result["validation"]["baseline_brier"]["mean"]
    assert len(result["validation"]["brier"]["block_95"]) == 2
    assert calibration_report([], [], [], 1.0)["status"] == "collecting"
