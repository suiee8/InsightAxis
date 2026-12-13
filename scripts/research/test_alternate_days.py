from datetime import date

import alternate_days as audit
import pytest


@pytest.mark.parametrize(
    "symbol,start,days",
    [
        ("BTCUSDT", date(2025, 3, 1), 1),
        ("ETHUSDT", date(2025, 2, 28), 2),
        ("XAUUSDT", date(2024, 1, 1), 1),
        ("BTCUSDT", date(2026, 12, 12), 1),
        ("BTCUSDT", date(2024, 2, 1), 29),
    ],
)
def test_scope_before_io(monkeypatch, symbol, start, days):
    monkeypatch.setattr(audit, "fetch_pair", lambda p: pytest.fail("unexpected fetch"))
    with pytest.raises(ValueError):
        audit.alternate(
            audit.Partition(
                symbol, "um", "klines", "5m", start, start + days * audit.DAY
            )
        )


def test_incomplete_day_is_unavailable(monkeypatch):
    start = date(2024, 1, 2)
    p = audit.Partition("BTCUSDT", "um", "klines", "5m", start, start + audit.DAY)
    monkeypatch.setattr(audit, "fetch_pair", lambda p: None)
    monkeypatch.setattr(audit, "validated", lambda p: {"status": "http_404"})
    monkeypatch.setattr(
        audit.ma1_rest,
        "candles",
        lambda p: ([(audit.epoch_ms(start),)], [{"sha256": "hash"}]),
    )
    assert audit.alternate(p) == ([], [], ["http_404", "hash"])
