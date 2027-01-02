"""Temporal boundaries and execution regressions on controlled paths."""

import json

import numpy as np
import pandas as pd
import pytest
import os
import torch

from .data import aggregate, align, information_bars, partition, read, validate
from .execution import Policy, barrier, marks, select, size
from .experiment import Experiment
from .features import features
from .meta import Meta, candidates
from .metrics import calibration, performance
from .model import HORIZONS, LEVELS, ChronosMacro, corridors, predict, train
from .structure import Pivot, breakout, impulse, pip, rank
from .validation import purged_kfold, uniqueness, walk_forward


def candles(n=1500):
    random = np.random.default_rng(832)
    close = 100 * np.exp(np.cumsum(random.normal(0, 0.01, n)))
    o = np.r_[100, close[:-1]]
    return pd.DataFrame(
        dict(
            close_time=(np.arange(n) + 1) * 3600000,
            o=o,
            c=close,
            h=np.maximum(o, close) * 1.002,
            l=np.minimum(o, close) * 0.998,
            v=random.uniform(10, 100, n),
        )
    )


def test_training_is_opt_in(monkeypatch):
    monkeypatch.delenv("INSIGHTAXIS_OFFLINE_REFIT", raising=False)
    with pytest.raises(RuntimeError, match="opt-in"):
        Meta().tree.fit(None, None)


def test_prefix_bitwise(tmp_path):
    torch.set_num_threads(1)
    x = candles()
    a, columns = features(x, {"4h": aggregate(x, "1h", "4h")})
    # Choose a real nonempty count, including its original and confirmation times.
    t = int(a.index[(a.index > 900) & (a.index < 1400) & (a.stage > 0)][0])
    changed = x.copy()
    changed.loc[t + 1 :, ["o", "h", "l", "c"]] *= 4.0
    changed.loc[t + 1 :, "v"] *= 18
    b, _ = features(changed, {"4h": aggregate(changed, "1h", "4h")})
    numeric = [*columns, "kalman", "atr", "4h_close_time"]
    assert a.loc[:t, numeric].to_numpy().tobytes() == b.loc[:t, numeric].to_numpy().tobytes()
    for field in ("counts", "pivots", "diagonals", "pattern", "regime"):
        assert a[field][: t + 1].to_list() == b[field][: t + 1].to_list()
    assert all(
        p.confirmation_time == r.close_time and p.pivot_time < p.confirmation_time
        for r in a.itertuples()
        for _, p in r.pivots
    )
    assert all(not r.counts for r in a.itertuples() if r.regime != "trend")
    assert a.loc[a.pattern != "", "expansion"].all()
    runs = []
    for j, frame in enumerate((x, changed)):
        run = Experiment(tmp_path / str(j), "1h", ("4h",))
        run.add_frames("BTC", "crypto", frame, {"4h": aggregate(frame, "1h", "4h")})
        runs.append(run)
    fit = np.array([(0, i) for i in range(500, 750)])
    key = np.array([[0, t]])
    net = train(runs[0].tapes, fit, 1)
    q, s = predict(net, runs[0].tapes, key)
    q2, s2 = predict(net, runs[1].tapes, key)
    assert q.tobytes() == q2.tobytes() and s.tobytes() == s2.tobytes()
    assert q.shape == (1, len(HORIZONS), len(LEVELS)) and (np.diff(q) > 0).all()
    assert (np.diff(corridors(100, 0.01, q)) > 0).all()
    assert candidates(runs[0].frames[0].iloc[[t]].reset_index(drop=True), q, s).equals(
        candidates(runs[1].frames[0].iloc[[t]].reset_index(drop=True), q2, s2)
    )


def test_clocks(tmp_path):
    x = candles(10)
    daily = aggregate(x, "1h", "4h")
    assert len(daily) == 2
    aligned = align(x, daily, "slow")
    assert aligned.slow_c.iloc[:3].isna().all()
    assert aligned.slow_c.iat[3] == x.c.iat[3] == aligned.slow_c.iat[6]
    assert aligned.slow_c.iat[7] == x.c.iat[7]
    assert len(aggregate(x.drop(index=2), "1h", "4h")) == 1
    assert len(information_bars(x.assign(v=1), 4, "volume")) == 2
    assert information_bars(x.assign(v=1), 150, "dollar").close_time.iat[0] == x.close_time.iat[1]
    with pytest.raises(ValueError):
        validate(x.assign(closed=False))
    with pytest.raises(ValueError):
        validate(pd.concat([x, x.assign(v=0)]))
    with pytest.raises(ValueError):
        validate(x.drop(index=2), 3600000)
    partition(tmp_path, x, "ABC", "equity", "1h")
    actual, category = read(tmp_path, "ABC", "1h")
    pd.testing.assert_frame_equal(actual, validate(x))
    assert category == "equity"


def points(prices):
    direction = 1 if prices[1] > prices[0] else -1
    return [
        Pivot(i, i, i + 1, p, direction * (1 if i % 2 else -1), 0.8 if i == 3 else 0.3, 1.0)
        for i, p in enumerate(prices)
    ]


@pytest.mark.parametrize(
    "prices", [[100, 110, 99, 130], [100, 110, 105, 114, 111, 125], [100, 110, 105, 109]]
)
def test_hard_pruning(prices):
    assert impulse(points(prices), 1) is None


def test_waves_and_patterns():
    impulse_points = points([100, 110, 105, 124, 117, 127])
    bull = impulse(impulse_points, 1)
    bear = impulse(points([300 - p.price for p in impulse_points]), 2)
    assert bull["invalidation"] == 127 and bull["next_wave"] == "A"
    assert bear["zone"] == pytest.approx(tuple(300 - v for v in reversed(bull["zone"])))
    assert impulse(points([100, 110, 105, 124, 110]), 1)["diagonal"]
    assert len(rank([bull, bear], 1)) == 1
    assert sum(v["confidence"] for v in rank([bull, bear])) < 1
    assert pip(impulse_points, 3)[1] == impulse_points[3]
    row = pd.Series(dict(Index=5, regime="range", expansion=False, atr=2, c=111))
    z = points([100, 110, 101])
    assert not breakout(z, row, 109)[0]
    row.expansion = True
    assert breakout(z, row, 109) == ("double_bottom", 1, 0.5)
    assert not breakout(z, row, 112)[0]


def test_intervals():
    a = np.repeat(np.arange(60), 2)
    b = a + np.arange(len(a)) % 4
    for fit, test in purged_kfold(a, b, 4, 2):
        assert all(b[i] < a[test].min() or a[i] > b[test].max() + 2 for i in fit)
    for rolling in [True, False]:
        for fit, test in walk_forward(a, b, 20, 10, 2, rolling):
            assert b[fit].max() + 2 < a[test].min()
            assert a[fit].min() == (a[test].min() - 20 if rolling else 0)
    np.testing.assert_allclose(uniqueness([2, 3], [3, 4]), [0.75, 0.75])


@pytest.mark.parametrize(
    ("prices", "regime", "trend", "previous", "close", "name"),
    [
        ([110, 100, 109], "range", 0, 101, 99, "double_top"),
        ([110, 100, 116, 100, 110], "range", 0, 101, 99, "head_shoulders"),
        ([100, 110, 94, 110, 100], "range", 0, 109, 111, "inverse_head_shoulders"),
        ([90, 112, 100, 110, 102], "trend", 1, 108, 109, "triangle"),
        ([90, 112, 100, 110, 98], "trend", 1, 108, 109, "flag"),
        ([90, 112, 100, 108, 98], "trend", 1, 105, 107, "wedge"),
    ],
)
def test_pattern_participation(prices, regime, trend, previous, close, name):
    row = pd.Series(dict(Index=len(prices), regime=regime, trend=trend, expansion=True, atr=2, c=close))
    assert breakout(points(prices), row, previous)[0] == name
    row.expansion = False
    assert not breakout(points(prices), row, previous)[0]


@pytest.mark.parametrize("side", [1, -1])
def test_fills(side):
    policy = Policy(horizon=3)
    p = np.array([[90, 91, 89, 90], [100, 101, 99, 100], [100, 110, 90, 100], [101, 101, 101, 101]], float)
    event = barrier(p, 0, side, 0.01, policy)
    assert event["reason"] == "stop" and event["exit"] == 2
    assert event["entry"] == pytest.approx(100 * (1 + side * 0.0004))
    assert event["net"] < -0.015 + 0.001
    p[2] = 100 - 10 * side
    assert barrier(p, 0, side, 0.01, policy)["net"] < -0.10
    p[2] = 100 + 10 * side
    assert barrier(p, 0, side, 0.01, policy)["hit"] == 1
    p[2] = 100
    assert barrier(p, 0, side, 0.01, policy)["reason"] == "time"
    assert size(0.5, 0.5, 0.01, policy) == 0
    events = pd.DataFrame(
        [dict(asset=0, i=0, side=side, regime="trend", probability=0.6, sigma=0.01, **event)] * 2
    )
    trades = select(events, 0.5, policy)
    assert len(trades) == 1
    r = marks(p, 0, 3, trades, policy)
    assert np.prod(1 + r) == pytest.approx(1 + trades[0]["ret"])
    assert performance(r, trades, 365)["max_drawdown"] > 0
    assert Meta().fit(*([pd.DataFrame()] * 3), policy).threshold == 1.0


@pytest.mark.skipif(os.getenv("INSIGHTAXIS_OFFLINE_REFIT") != "1", reason="optional historical refit")
def test_experiment(tmp_path):
    run = Experiment(tmp_path, "1h", ())
    x = candles(2400)
    for name, category in [("AAA", "equity"), ("BBB", "fx")]:
        run.add_frames(name, category, x, {})
    report = run.run(2000, 400, epochs=1)
    fold = report["folds"][0]
    assert fold["last_train_label"] < fold["start"]
    assert fold["calibrated"]
    assert len(fold["purged_cv"]) == 3
    snapshot = run.forecast("AAA")
    assert snapshot["close_time"] == x.close_time.iat[-1]
    assert np.isfinite(snapshot["prices"]).all() and abs(snapshot["target_weight"]) <= 1
    assert fold["assets"]["AAA"]["all"]["baseline"]["trades"] > 0
    assert fold["assets"]["BBB"]["all"]["forecast"]["12"]["n"] == 388
    json.dumps(report, allow_nan=False)

    class Pipeline:
        def predict_quantiles(self, inputs, prediction_length, quantile_levels):
            assert inputs[0][0, -1] == 0
            return [torch.ones(1, prediction_length, len(quantile_levels))], None

    result = ChronosMacro(Pipeline()).blend(run.tapes[0], 500, np.zeros((3, 5)))
    assert np.allclose(result[-1], 0.2) and not result[0].any()
    assert calibration(np.zeros((1, 3, 5)), np.ones((1, 3)))["1"]["pinball"] == pytest.approx(0.5)

    # Retrain from scratch with a changed tail, then compare the entire frozen
    # scoring path before that tail, including the calibrated meta probabilities.
    other = Experiment(tmp_path / "perturbed", "1h", ())
    changed = x.copy()
    changed.loc[2200:, ["o", "h", "l", "c"]] *= 1.75
    changed.loc[2200:, "v"] *= 7
    for name, category in [("AAA", "equity"), ("BBB", "fx")]:
        other.add_frames(name, category, changed, {})
    other.run(2000, 400, epochs=1)
    assert run.classifier.threshold == other.classifier.threshold

    def before_change(experiment):
        rows = experiment.frames[0].iloc[2000:2200]
        q, p = predict(experiment.net, experiment.tapes, experiment.keys(rows))
        proposals = candidates(rows, q, p)
        assert len(proposals)
        probs = experiment.classifier.probability(proposals)
        return q.tobytes(), p.tobytes(), probs.tobytes()

    assert before_change(run) == before_change(other)
