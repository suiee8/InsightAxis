import pytest
from blocker_audit import START, epoch_ms, ordered


def test_quarantine_is_only_a_permutation():
    rows = [(epoch_ms(START) + 300000 * i, "BTCUSDT", i + 1.0) for i in range(288)]
    assert ordered(rows[::-1], "BTCUSDT", START) == [(t, x) for t, _, x in rows]
    for bad in (
        rows[1:],
        rows + [rows[0]],
        rows[:-1] + [rows[0]],
        [(rows[0][0], "XAGUSDT", 1.0)] + rows[1:],
        [(rows[0][0], "BTCUSDT", float("nan"))] + rows[1:],
    ):
        with pytest.raises(ValueError):
            ordered(bad, "BTCUSDT", START)
