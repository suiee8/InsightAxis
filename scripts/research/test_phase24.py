import numpy as np
import pytest
from ma1_barriers import known, resolve, summarize, funding
from ma1_data import allow, Partition, END, DAY
from ma1_models import jobs
from insightaxis_api.store import Bars


def test_a1_only():
    assert len(jobs("test")) == 191
    with pytest.raises(ValueError):
        allow(Partition("BTCUSDT", "spot", "klines", "5m", END - DAY, END))
    with pytest.raises(ValueError):
        allow(Partition("BTCUSDT", "um", "klines", "5m", END, END + DAY))


def test_settlement_availability():
    events = np.array([[100, 1, 100], [200, 2, 101]])
    assert known(events, 99, 100) is None
    assert known(events, 100, 100) == 1 and known(events, 199, 100) == 1
    assert known(events, 200, 100) == 2 and known(events, 301, 100) is None
    assert (
        funding({"events": events, "ranges": [[0, 150], [151, 300]]}, 120, 201) is None
    )


@pytest.mark.parametrize("side", ["long", "short"])
@pytest.mark.parametrize("multiple", [1, 2])
def test_walk_gambler_ruin(side, multiple):
    # Unit steps cannot jump across the +/-1 or +2 barriers.
    rng = np.random.default_rng(104729)
    rows = []
    for i in range(3000):
        start = i * 86400000
        c = 100 + np.cumsum(rng.choice([-1, 1], size=48))
        o = np.r_[100, c[:-1]]
        bars = Bars(
            start + np.arange(48) * 300000,
            o,
            np.maximum(o, c),
            np.minimum(o, c),
            c,
            np.ones(48),
        )
        rows.append(
            resolve((0, start - 300000, start, 1, bars, []), "5m", side, multiple)
        )
    assert abs(np.mean([r[1] for r in rows]) - 1 / (1 + multiple)) < 0.03
    summary = summarize(rows[:360])
    assert summary["matched"] == 360 and summary["interval"][1] > summary["interval"][0]
    assert summary["stress"] < summary["expected"]
