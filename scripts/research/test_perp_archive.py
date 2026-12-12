from datetime import UTC, date, datetime

import pytest

import perp_archive as a
from perp_coverage import reconcile
from insightaxis_api.market_scope import MARKETS, PERPETUALS
from insightaxis_api.metals_session import underlying_off_hours


def test_exclusion_before_access(monkeypatch):
    monkeypatch.setattr(a, "request", lambda url: pytest.fail("network access"))
    for start, end in [("2025-03-01", "2025-04-01"), ("2026-10-01", "2026-11-01"),
                       ("2025-02-01", "2026-11-02"), ("2024-01-01", "2024-01-05")]:
        with pytest.raises(ValueError):
            a.fetch_pair(a.Partition("BTCUSDT", "um", "klines", "5m",
                                     date.fromisoformat(start), date.fromisoformat(end)))
    for kind in ("fundingRate", "metrics", *a.TF):
        for p in a.plan("BTCUSDT", date(2026, 12, 1), kind):
            assert p.end <= a.DENY[0] or p.start >= a.DENY[1]
            assert "/futures/um/" in a.source(p)


def test_legacy_scope():
    assert len(MARKETS) == len(PERPETUALS) == 4
    assert [m["marketType"] for m in MARKETS] == ["spot", "spot", "perp", "perp"]
    assert {m["symbol"] for m in PERPETUALS} == {a.identity(s).split("/", 2)[2] for s in a.SYMBOLS}


def test_calendar():
    def check(stamp):
        ms = int(datetime.fromisoformat(stamp).replace(tzinfo=UTC).timestamp() * 1000)
        return underlying_off_hours("XAU/USDT:USDT", ms)
    assert check("2026-11-26T18:00")
    assert check("2026-12-06T22:59")
    assert not check("2026-12-06T23:00")
    assert check("2026-12-25T12:00") is None


def test_reconcile():
    rows = [(i * 300000, 2, 3, 1, 2, 100, 50) for i in range(3)]
    native = [(0, 2, 3, 1, 2, 300, 150)]
    assert reconcile(rows, native, "15m")
    assert not reconcile(rows[:-1], native, "15m")
    assert not reconcile(rows, [(0, 2, 4, 1, 2, 300, 150)], "15m")
