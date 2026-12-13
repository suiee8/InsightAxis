import json

import numpy as np
import pytest
from phase27_descriptive import DEST, INTERVALS, MS, coarse, posterior


def test_random_walk_shrinkage():
    assert posterior(0, 0)["p"] == pytest.approx(1 / 3)
    assert posterior(1, 1)["p"] == pytest.approx((1 + 4 / 3) / 5)
    large = posterior(70000, 100000)
    assert large["p"] == pytest.approx(0.7, abs=0.0001)
    assert large["interval"][0] < 0.7 < large["interval"][1]
    assert large["priorShare"] < 0.0001
    with pytest.raises(ValueError):
        posterior(2, 1)


def test_only_complete_parents():
    bars = np.array([[i * 300000, 10, 12, 9, 11, 2, 1] for i in range(6)])
    assert coarse(bars, 900000)[0].tolist() == [0, 10, 12, 9, 11, 6, 3]
    with pytest.raises(ValueError):
        coarse(bars[:-1], 900000)
    bars[3, 0] += 1
    with pytest.raises(ValueError):
        coarse(bars, 900000)


def test_quarantine_propagates_to_silver_children():
    doc = json.loads(DEST.read_bytes())
    assert len(doc["cells"]) == 44
    for key, cell in doc["cells"].items():
        symbol, tf = key.split("/")
        if INTERVALS[tf] >= 300000:
            excluded = MS if symbol == "XAGUSDT" else 0
            assert cell["bars"] * INTERVALS[tf] == doc["cutoff"] - cell["start"] - excluded
        for row in cell["sides"].values():
            assert sum(row["folds"]) == row["n"]
            assert row["fundingN"] <= row["n"]
