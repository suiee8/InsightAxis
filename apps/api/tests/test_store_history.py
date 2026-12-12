from __future__ import annotations

import pytest

from insightaxis_api.history import HistoryService
from insightaxis_api.store import Bars, CandleStore, merge_intervals, missing_ranges
from insightaxis_api.timeframes import Timeframe

from .conftest import MIN, T_NOW, FakeProvider


def test_merge_and_missing_ranges() -> None:
    assert merge_intervals([(0, 2), (3, 5), (10, 12)], 1) == [(0, 5), (10, 12)]
    assert missing_ranges([], 0, 10, 1) == [(0, 10)]
    assert missing_ranges([(0, 10)], 2, 8, 1) == []
    assert missing_ranges([(3, 5)], 0, 10, 1) == [(0, 2), (6, 10)]
    assert missing_ranges([(0, 4), (8, 20)], 0, 10, 1) == [(5, 7)]
    assert missing_ranges([(20, 30)], 0, 10, 1) == [(0, 10)]


def test_store_upsert_dedupes_and_reads_latest_n(store: CandleStore) -> None:
    rows = [[t * MIN, 1, 2, 0.5, 1.5, 3] for t in range(10)]
    store.upsert("v", "S", "1m", Bars.from_rows(rows))
    store.upsert("v", "S", "1m", Bars.from_rows([[5 * MIN, 9, 9, 9, 9, 9]]))  # replace one bar
    assert store.count() == 10
    b = store.read("v", "S", "1m", 0, 9 * MIN, limit=3)
    assert list(b.ts) == [7 * MIN, 8 * MIN, 9 * MIN]
    assert store.read("v", "S", "1m", 5 * MIN, 5 * MIN).c[0] == 9
    assert len(store.read("v", "OTHER", "1m", 0, 10 * MIN)) == 0


def test_interleaved_writes_and_reads_do_not_leave_unfinished_results(store: CandleStore) -> None:
    # Regression: DuckDB 2.x raised ResourceInUse when an INSERT result was left unfetched.
    for k in range(5):
        store.upsert(
            "v", "S", "1m", Bars.from_rows([[(k * 10 + t) * MIN, 1, 2, 0.5, 1.5, 3] for t in range(10)])
        )
        store.add_coverage("v", "S", "1m", k * 10 * MIN, (k * 10 + 9) * MIN, MIN)
        assert len(store.read("v", "S", "1m", 0, 10**12, limit=5)) == 5
        assert store.count() == (k + 1) * 10


def test_store_survives_reopen(tmp_path: object) -> None:
    path = f"{tmp_path}/ohlcv.duckdb"
    s = CandleStore(path)
    s.upsert("v", "S", "1m", Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3]]))
    s.add_coverage("v", "S", "1m", 0, 0, MIN)
    s.close()
    s2 = CandleStore(path)
    assert s2.count() == 1 and s2.covered("v", "S", "1m") == [(0, 0)]
    s2.close()


def test_coverage_merges(store: CandleStore) -> None:
    store.add_coverage("v", "S", "1m", 0, 5 * MIN, MIN)
    store.add_coverage("v", "S", "1m", 6 * MIN, 9 * MIN, MIN)
    store.add_coverage("v", "S", "1m", 20 * MIN, 30 * MIN, MIN)
    assert store.covered("v", "S", "1m") == [(0, 9 * MIN), (20 * MIN, 30 * MIN)]


def test_parquet_export(store: CandleStore, tmp_path: object) -> None:
    import duckdb

    store.upsert(
        "binance", "BTC/USDT", "1m", Bars.from_rows([[t * MIN, 1, 2, 0.5, 1.5, 3] for t in range(5)])
    )
    out = store.export_parquet(f"{tmp_path}/pq")
    glob = f"{out.as_posix()}/**/*.parquet"
    rows = duckdb.sql(
        "SELECT venue, tf, count(*) FROM read_parquet($g, hive_partitioning=1) GROUP BY ALL",
        params={"g": glob},
    ).fetchall()
    assert rows == [("binance", "1m", 5)]


async def test_history_never_stores_forming_bar(store: CandleStore) -> None:
    p = FakeProvider()
    h = HistoryService(store, {"binance": p})
    res = await h.get("binance", "BTC/USDT", Timeframe.M1, limit=10)
    assert len(res.bars) == 10 and res.forming is not None
    assert int(res.forming[0]) == T_NOW - T_NOW % MIN
    stored = store.read("binance", "BTC/USDT", "1m", 0, T_NOW)
    assert int(stored.ts.max()) < res.forming[0]


async def test_history_listing_start_is_covered_not_refetched(store: CandleStore) -> None:
    p = FakeProvider()
    p.first_ts = T_NOW - T_NOW % MIN - 30 * MIN  # only 30 closed bars exist
    h = HistoryService(store, {"binance": p})
    res = await h.get("binance", "BTC/USDT", Timeframe.M1, limit=500)
    assert len(res.bars) == 30
    assert res.has_more is False
    calls = len(p.range_calls)
    await h.get("binance", "BTC/USDT", Timeframe.M1, limit=500)
    assert len(p.range_calls) == calls


async def test_history_settle_time_keeps_just_closed_bar_out_of_store(store: CandleStore) -> None:
    p = FakeProvider(now=T_NOW)
    p.settle_ms = 45_000  # the bar that closed 30 s ago is not final yet
    h = HistoryService(store, {"binance": p})
    await h.get("binance", "BTC/USDT", Timeframe.M1, limit=5)
    last_bucket = T_NOW - T_NOW % MIN
    stored = store.read("binance", "BTC/USDT", "1m", 0, T_NOW)
    assert int(stored.ts.max()) == last_bucket - 2 * MIN


@pytest.mark.parametrize("tf", [Timeframe.M5, Timeframe.H1, Timeframe.D1])
async def test_history_other_timeframes_align(store: CandleStore, tf: Timeframe) -> None:
    h = HistoryService(store, {"binance": FakeProvider()})
    res = await h.get("binance", "BTC/USDT", tf, limit=20)
    assert len(res.bars) == 20
    assert all(int(t) % tf.ms == 0 for t in res.bars.ts)


async def test_history_pages_include_last_allowed_candle(store: CandleStore) -> None:
    h = HistoryService(store, {"binance": FakeProvider()})
    floor = T_NOW - T_NOW % MIN - 3 * MIN
    recent = await h.get("binance", "BTC/USDT", Timeframe.M1, limit=2, floor_ms=floor)
    assert recent.has_more
    last = await h.get(
        "binance", "BTC/USDT", Timeframe.M1, limit=2, floor_ms=floor, end=int(recent.bars.ts[0]) - 1
    )
    assert list(last.bars.ts) == [floor]
    assert not last.has_more
