import pytest
from blocker_audit import START, epoch_ms, ordered
from silver_crosscheck import roll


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


def test_silver_trade_order_and_scope():
    rows = [
        {"a": 10, "T": 1200, "q": "2", "p": "8", "m": False},
        {"a": 11, "T": 1300, "q": "5", "p": "7", "m": True},
    ]
    assert roll(rows, 1000, 500) == (1000, 8, 8, 7, 7, 7, 2)
    for invalid in (
        [],
        rows[::-1],
        [rows[0], dict(rows[1], a=12)],
        [dict(rows[0], T=1500)],
    ):
        with pytest.raises(ValueError):
            roll(invalid, 1000, 500)
