import numpy as np
from metals_features import MS, STEP, asof, choose, features


def test_availability_and_staleness():
    t = np.arange(7) * MS
    np.testing.assert_array_equal(
        asof(t, np.array([1, 6]), np.array([2, 4])), [0, 2, 2, 2, 2, 0, 4]
    )


def test_target_and_peer_future_cannot_change_features():
    t = np.arange(20) * STEP
    p = np.arange(1, 21, dtype=float)
    feeds = {"dollar": (np.array([0]), np.array([0.1]))}
    base = features((t, p), (t, p), feeds)
    changed = p.copy()
    changed[14:] += 10
    other = features((t, changed), (t[:14], p[:14]), feeds)
    for name in base:
        np.testing.assert_allclose(base[name][:9, :-1], other[name][:9, :-1])
        assert base[name][8, -1] != other[name][8, -1]


def test_one_metric_alone_is_insufficient():
    scores = {
        "baseline": {"correct": 10, "mae_bp": 2},
        "dollar": {"correct": 11, "mae_bp": 2.01},
        "yield": {"correct": 10, "mae_bp": 1.99},
    }
    assert choose(scores) is None
    scores["yield"]["correct"] = 11
    assert choose(scores) == "yield"
