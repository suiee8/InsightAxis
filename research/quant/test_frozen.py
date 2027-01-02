"""Audit the sealed policy, prediction clock and settlement ledger."""

import json
import os
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from .data import aggregate
from .experiment import Experiment
from .frozen_data import STEP, load_tape
from .overlay import INPUTS, trend_rows
from .validate_frozen import FOLDER, SEAL, decisions, paired, read_lock

ROOT = Path(os.environ.get("QUANT_ARCHIVES", "data/quant-research"))


def test_lock_matches_original_fit_and_rejects_tampering(tmp_path):
    lock, _ = read_lock()
    original = json.loads((FOLDER.parent / "ema-results.json").read_text(encoding="utf8"))
    fit = original["models"]["extended"][-1]
    assert lock["checkpoint"] == fit["model_sha256"]
    assert lock["last_label"] == max(fit["ends"]) < fit["month"] < lock["start"]
    for key in ("offset", "reference"):
        assert lock[key] == fit[key]
    for key in ("power", "cutoff"):
        assert lock[key] == fit["chosen"][key]
    assert lock["arms"] == {"BTCUSDT": "size", "ETHUSDT": "both"}
    manifest = tmp_path / "freeze.json"
    manifest.write_text(json.dumps({**lock, "power": 2}), encoding="utf8")
    with pytest.raises(ValueError, match="lock mismatch"):
        read_lock(tmp_path)
    manifest.write_bytes((FOLDER / "freeze.json").read_bytes())
    (tmp_path / "ema-2025-02.txt").write_bytes(b"incorrect model")
    with pytest.raises(ValueError, match="model or feature mismatch"):
        read_lock(tmp_path)


def test_checkpoint_scoring_is_restricted():
    from .sealed_tree import SealedTrees

    with pytest.raises(ValueError, match="unrecognized"):
        SealedTrees(b"untrusted", INPUTS)
    _, scorer = read_lock()
    with pytest.raises(ValueError, match="order"):
        scorer.predict(pd.DataFrame(columns=INPUTS[::-1]))
    with pytest.raises(ValueError, match="non-finite"):
        scorer.predict(pd.DataFrame(np.nan, index=[0], columns=INPUTS))


def test_only_eth_can_veto():
    lock, _ = read_lock()

    class Predictor:
        def predict(self, features, **kwargs):
            assert list(features.columns) == INPUTS
            return np.array([-20, 1, 20]) - lock["offset"]

    frame = pd.DataFrame(0.0, index=range(3), columns=[*INPUTS, "future_net"])
    p, btc = decisions(lock, Predictor(), "BTCUSDT", frame)
    _, eth = decisions(lock, Predictor(), "ETHUSDT", frame)
    assert p[1] < lock["cutoff"] < p[2]
    assert btc[0] == eth[0] == 1
    assert 0.25 < btc[1] == eth[1] < 1
    assert btc[2] == 0.25 and eth[2] == 0
    identical = np.linspace(0.9, 1.1, 100)
    assert paired(identical, identical)["interval975"] == [0, 0]


@pytest.mark.parametrize("symbol", ["BTCUSDT", "ETHUSDT"])
def test_frozen_accounts_reconcile(symbol):
    lock, _ = read_lock()
    result = json.loads((FOLDER / "validation.json").read_text(encoding="utf8"))
    assert result["seal"] == SEAL
    metrics = result["assets"][symbol]["metrics"]
    ledger = pd.read_csv(FOLDER / "trades.csv").query("asset == @symbol")
    monthly = pd.read_csv(FOLDER / "monthly.csv").query("asset == @symbol")
    assert monthly.month.tolist() == pd.period_range("2025-03", "2026-12", freq="M").astype(str).tolist()
    assert ledger.decision.iat[0] == lock["start"] + STEP
    assert ledger.exit_time.iat[-1] == lock["limit"]
    assert (ledger.exit_time > ledger.decision).all()
    np.testing.assert_array_equal(ledger.exit_time.iloc[:-1], ledger.decision.iloc[1:])
    np.testing.assert_array_equal(ledger.side.iloc[:-1], -ledger.side.iloc[1:])
    weights = ((1 - ledger.p_loss) / (1 - lock["reference"])).clip(0.25, 1)
    if symbol == "ETHUSDT":
        weights[ledger.p_loss > lock["cutoff"]] = 0
    np.testing.assert_allclose(ledger.weight, weights)
    for arm in ("ema", "frozen"):
        stats = metrics[arm]
        unit = ledger[arm + "_units"]
        assert (unit > 0).sum() == stats["trades"]
        charge = (ledger.entry_fill + ledger.exit_fill) * unit * 0.0005
        np.testing.assert_allclose(ledger[arm + "_commission"], charge, atol=1e-9)
        pnl = ledger.side * unit * (ledger.exit_fill - ledger.entry_fill) - charge + ledger[arm + "_funding"]
        np.testing.assert_allclose(ledger[arm + "_pnl"], pnl, atol=1e-8)
        before = lock["initial"] + pnl.cumsum().shift(fill_value=0)
        np.testing.assert_allclose(unit * ledger.entry_fill / before, weights if arm == "frozen" else 1)
        assert stats["final_usdt"] == pytest.approx(lock["initial"] + pnl.sum())
        assert stats["total_return"] == pytest.approx((1 + monthly[arm]).prod() - 1)
        for col in ("funding", "commission", "spread_impact"):
            assert ledger[arm + "_" + col].sum() == pytest.approx(stats[col + "_usdt"])
        assert ledger[arm + "_settlements"].sum() == stats["settlements"]


@pytest.mark.skipif(not (ROOT / "phase28/daily").exists(), reason="local exchange archives required")
@pytest.mark.parametrize("symbol", ["BTCUSDT", "ETHUSDT"])
def test_raw_funding_and_truncated_prediction_replay(tmp_path, symbol):
    lock, model = read_lock()
    bars, events, audit = load_tape(ROOT, symbol, lock)
    result = json.loads((FOLDER / "validation.json").read_text(encoding="utf8"))
    assert audit == result["inputs"][symbol]
    ledger = pd.read_csv(FOLDER / "trades.csv").query("asset == @symbol")
    # Assign each actual exchange event independently to the preceding signal.
    slots = events.time.to_numpy() // 1000 * 1000
    idx = np.searchsorted(ledger.decision, slots, side="left") - 1
    assert idx[0] == -1 and np.all(idx[1:] >= 0)
    payment = np.bincount(idx[1:], weights=(events.rate * events.mark).to_numpy()[1:], minlength=len(ledger))
    for arm in ("ema", "frozen"):
        expected = -ledger.side * ledger[arm + "_units"] * payment
        np.testing.assert_allclose(expected, ledger[arm + "_funding"], atol=1e-9)
    # Remove the full last year, then replicate both the original fit month's
    # predictions and all later decisions through December 2025.
    cutoff = 1767225600000
    bars = bars[bars.close_time <= cutoff]
    engine = Experiment(tmp_path)
    try:
        engine.add_frames(symbol, "crypto", bars, {tf: aggregate(bars, "4h", tf) for tf in engine.higher})
        frame = engine.frames[0].set_index("close_time")
        past = pd.read_csv(FOLDER.parent / "ema-legs.csv").query(
            "asset == @symbol and window == 'primary' and decision >= 1738368000000"
        )
        assert len(past) > 0 and past.decision.max() < lock["start"]
        for subset in [past, ledger[ledger.decision < cutoff]]:
            rows = frame.loc[subset.decision]
            p, _ = decisions(lock, model, symbol, trend_rows(rows))
            np.testing.assert_array_equal(rows.baseline, subset.side)
            np.testing.assert_allclose(p, subset.p_loss, atol=1e-12, rtol=1e-12)
    finally:
        engine.close()
