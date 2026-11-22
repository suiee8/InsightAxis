"""Taker-buy volume: parsing, storage, migration and the candles API (it feeds volume delta and CVD)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import duckdb
import numpy as np
import pytest
from fastapi.testclient import TestClient

from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.providers.ccxt_provider import parse_binance_klines
from insightaxis_api.store import Bars, CandleStore

from .conftest import MIN, FakeProvider


def test_binance_kline_rows_keep_taker_buy_base_volume() -> None:
    # [openTime, o, h, l, c, volume, closeTime, quoteVolume, trades, takerBuyBase, takerBuyQuote, ignore]
    raw: list[list[object]] = [
        [
            1_800_000_000_000,
            "100.0",
            "101.5",
            "99.5",
            "101.0",
            "12.5",
            1_800_000_059_999,
            "1250",
            80,
            "7.25",
            "725",
            "0",
        ],
        [
            1_800_000_060_000,
            "101.0",
            "102.0",
            "100.5",
            "100.75",
            "3.0",
            1_800_000_119_999,
            "300",
            20,
            "0.0",
            "0",
            "0",
        ],
        [1, "1", "1", "1", "1", "1"],  # malformed (short) rows are skipped
    ]
    assert parse_binance_klines(raw) == [
        [1_800_000_000_000, 100.0, 101.5, 99.5, 101.0, 12.5, 7.25],
        [1_800_000_060_000, 101.0, 102.0, 100.5, 100.75, 3.0, 0.0],
    ]


def test_bars_from_rows_with_and_without_buy_volume() -> None:
    b = Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3, 2.0], [MIN, 1, 2, 0.5, 1.5, 3]])
    assert b.buy_volume()[0] == 2.0 and np.isnan(b.buy_volume()[1])
    plain = Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3]])
    assert np.isnan(plain.buy_volume()[0])
    assert len(Bars.empty().buy_volume()) == 0


def test_store_round_trips_buy_volume_and_keeps_unknown_as_null(store: CandleStore) -> None:
    store.upsert(
        "binance", "S", "1m", Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3, 2.0], [MIN, 1, 2, 0.5, 1.5, 3, 0.0]])
    )
    store.upsert("bybit", "S", "1m", Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3]]))
    got = store.read("binance", "S", "1m", 0, MIN)
    assert list(got.buy_volume()) == [2.0, 0.0]  # a real zero stays zero
    other = store.read("bybit", "S", "1m", 0, MIN)
    assert np.isnan(other.buy_volume()[0])
    # Unknown is NULL in the file, not 0 and not NaN.
    assert store.count() == 3
    nulls = store._con.execute("SELECT count(*) FROM candles WHERE bv IS NULL").fetchone()
    assert nulls == (1,)


def test_old_store_gets_the_column_and_drops_only_binance_history(tmp_path: Path) -> None:
    path = str(tmp_path / "old.duckdb")
    con = duckdb.connect(path)
    con.execute(
        "CREATE TABLE candles (venue VARCHAR NOT NULL, symbol VARCHAR NOT NULL, tf VARCHAR NOT NULL, "
        "ts BIGINT NOT NULL, o DOUBLE NOT NULL, h DOUBLE NOT NULL, l DOUBLE NOT NULL, c DOUBLE NOT NULL, "
        "v DOUBLE NOT NULL, PRIMARY KEY (venue, symbol, tf, ts))"
    )
    con.execute(
        "CREATE TABLE coverage (venue VARCHAR NOT NULL, symbol VARCHAR NOT NULL, tf VARCHAR NOT NULL, "
        "start_ts BIGINT NOT NULL, end_ts BIGINT NOT NULL)"
    )
    for v in ("binance", "bybit"):
        con.execute("INSERT INTO candles VALUES (?, 'S', '1m', 0, 1, 2, 0.5, 1.5, 3)", [v])
        con.execute("INSERT INTO coverage VALUES (?, 'S', '1m', 0, 0)", [v])
    con.close()

    s = CandleStore(path)
    assert (
        s.count("binance") == 0 and s.covered("binance", "S", "1m") == []
    )  # will be fetched again, with buy volume
    assert s.count("bybit") == 1 and s.covered("bybit", "S", "1m") == [(0, 0)]  # untouched
    s.upsert("binance", "S", "1m", Bars.from_rows([[0, 1, 2, 0.5, 1.5, 3, 1.0]]))
    s.close()

    s2 = CandleStore(path)  # opening again must not drop what was refetched
    assert s2.count("binance") == 1 and s2.read("binance", "S", "1m", 0, 0).buy_volume()[0] == 1.0
    s2.close()


class BuyVolumeProvider(FakeProvider):
    """Reports taker-buy volume = 30% of volume on closed bars (and on the forming bar)."""

    def bar(self, t: int) -> list[float]:
        return [*super().bar(t), 3.0]


@pytest.fixture
def bv_client(settings: Settings, store: CandleStore) -> Iterator[TestClient]:
    app = create_app(settings, providers={"binance": BuyVolumeProvider()}, store=store)
    with TestClient(app) as c:
        yield c


def test_candles_api_returns_buy_volume_per_bar(bv_client: TestClient) -> None:
    body = bv_client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 20}
    ).json()
    cols = body["columns"]
    assert len(cols["bv"]) == len(cols["ts"]) == 21  # 20 closed bars and the forming one
    assert all(x == 3.0 for x in cols["bv"])
    # Served from the store the second time: still there.
    again = bv_client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 20}
    ).json()
    assert again["columns"]["bv"] == cols["bv"]
    rows = bv_client.get(
        "/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 5, "format": "rows"}
    ).json()
    assert all(r["bv"] == 3.0 for r in rows["rows"])


def test_venues_without_buy_volume_return_null_not_zero(client: TestClient) -> None:
    body = client.get("/api/v1/candles", params={"symbol": "BTC/USDT", "timeframe": "1m", "limit": 10}).json()
    assert body["columns"]["bv"] == [None] * len(body["columns"]["ts"])
