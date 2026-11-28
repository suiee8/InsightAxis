"""Pre-holdout-only market input reader for the registered evidence evaluation."""

from __future__ import annotations

import hashlib
import json
from datetime import date
from pathlib import Path

import duckdb
import numpy as np
from binance_import import (
    CORE,
    FORMAT,
    FUNDING_TIMESTAMP_TOLERANCE_MS,
    OTHER,
    STEPS,
    epoch_ms,
    partitions,
)
from simulation import CandleSeries

WARMUP = epoch_ms(date(2021, 10, 1))
TRAIN = epoch_ms(date(2022, 10, 1))
VALIDATION = epoch_ms(date(2024, 5, 17))
HOLDOUT = epoch_ms(date(2025, 3, 10))
HOUR, DAY = STEPS["1h"], STEPS["1d"]
CANDLE_FLAGS = (
    "malformed_rows",
    "misaligned_bar",
    "bad_ohlcv",
    "outside_partition",
    "timestamp_reversals",
    "duplicate_timestamps",
    "missing_intervals",
    "missing_partition_edges",
    "empty_archive",
    "precision_over_18_places",
)
FUNDING_FLAGS = (
    "malformed_rows",
    "unusual_funding",
    "outside_partition",
    "timestamp_reversals",
    "duplicate_timestamps",
    "empty_archive",
    "precision_over_18_places",
)
A1_EXCLUDED_ARCHIVE_KEYS = frozenset(
    {
        "klines/spot/BTCUSDT/1h/2021-12-01",
        "klines/spot/ETHUSDT/1h/2021-12-01",
        "klines/spot/BTCUSDT/1h/2023-03-01",
        "klines/spot/ETHUSDT/1h/2023-03-01",
    }
)


class ArchiveUnavailable(ValueError):
    """The pre-registered data requirements were not met."""


def required_input_archive_keys() -> set[str]:
    candles = partitions(
        date(2021, 10, 1),
        date(2025, 3, 10),
        CORE + OTHER,
        ("spot", "um"),
        ("klines",),
        None,
    )
    funding = partitions(
        date(2022, 9, 1),
        date(2025, 3, 10),
        CORE,
        ("um",),
        ("fundingRate",),
        None,
    )
    return {partition.key for partition in (*candles, *funding)}


def check_receipts(db: duckdb.DuckDBPyConnection) -> None:
    formats = [
        row[0] for row in db.execute("SELECT DISTINCT format FROM archives").fetchall()
    ]
    if formats and formats != [FORMAT]:
        raise ArchiveUnavailable(
            f"receipt format mismatch: expected format {FORMAT}, found {formats}; "
            "use the audit tool to inspect the original store and keep receipt versions separate"
        )
    receipt_status = dict(
        db.execute(
            "SELECT key, status FROM archives WHERE format = ?", [FORMAT]
        ).fetchall()
    )
    unavailable = sorted(
        key
        for key in required_input_archive_keys()
        if key not in A1_EXCLUDED_ARCHIVE_KEYS
        and receipt_status.get(key) != "imported"
    )
    if unavailable:
        preview = ", ".join(unavailable[:3])
        more = f" (+{len(unavailable) - 3} more)" if len(unavailable) > 3 else ""
        raise ArchiveUnavailable(
            f"{len(unavailable)} required candle/funding archive receipts are "
            f"missing or not imported: {preview}{more}"
        )
    requested = db.execute(
        """SELECT key, symbol, market, timeframe, dataset, date_start, date_end, report
        FROM archives WHERE status = 'imported' AND format = ? AND dataset IN ('klines', 'fundingRate')
        AND date_start < ? AND date_end > ? AND date_end <= ?""",
        [
            FORMAT,
            date(2025, 3, 10),
            date(2021, 10, 1),
            date(2025, 3, 10),
        ],
    ).fetchall()
    if not requested:
        raise ArchiveUnavailable("no imported Binance candle or funding archives")
    for key, symbol, market, tf, dataset, start, end, raw in requested:
        if key in A1_EXCLUDED_ARCHIVE_KEYS:
            continue
        relevant = WARMUP if dataset == "klines" else TRAIN - DAY
        # Check complete partition receipts. A boundary partition is checked from the bounded rows.
        if not (epoch_ms(start) >= relevant and epoch_ms(end) <= HOLDOUT):
            continue
        flags = json.loads(raw)["flags"]
        critical = CANDLE_FLAGS if dataset == "klines" else FUNDING_FLAGS
        found = [name for name in critical if flags.get(name, 0)]
        if found:
            raise ArchiveUnavailable(
                f"{market}:{symbol} {tf} {dataset} {start}: {', '.join(found)}"
            )


def candle_series(
    db: duckdb.DuckDBPyConnection, symbol: str, market: str, tf: str
) -> CandleSeries:
    columns = db.execute(
        """
        SELECT ts, o, h, l, c, v, bv, close_us, quote_v, buy_quote_v, trades
        FROM klines WHERE symbol = ? AND market = ? AND timeframe = ?
        AND ts >= ? AND ts < ? ORDER BY ts
        """,
        [symbol, market, tf, WARMUP, HOLDOUT],
    ).fetchnumpy()
    label = f"{market}:{symbol}:{tf}"
    step = STEPS[tf]
    expected = np.arange(WARMUP, HOLDOUT, step)
    if not np.array_equal(columns["ts"], expected):
        raise ArchiveUnavailable(
            f"{label}: incomplete or non-unique candle grid ({len(columns['ts'])}/{len(expected)})"
        )
    if any(
        np.ma.is_masked(col) or not np.isfinite(col).all() for col in columns.values()
    ):
        raise ArchiveUnavailable(f"{label}: missing or nonfinite candle values")
    close_unit = np.where(
        (market == "spot") & (expected >= epoch_ms(date(2025, 1, 1))), 1, 1000
    )
    if not np.array_equal(columns["close_us"], (expected + step) * 1000 - close_unit):
        raise ArchiveUnavailable(f"{label}: incorrect close timestamps")
    o, h, low, c, v, bv = (columns[name] for name in ("o", "h", "l", "c", "v", "bv"))
    quote, buy_quote, count = (
        columns[name] for name in ("quote_v", "buy_quote_v", "trades")
    )
    if np.any(
        (low <= 0)
        | (low > np.minimum(o, c))
        | (np.maximum(o, c) > h)
        | (bv < 0)
        | (bv > v)
        | (buy_quote < 0)
        | (buy_quote > quote)
        | (count < 0)
    ):
        raise ArchiveUnavailable(f"{label}: invalid OHLC or volume")
    return CandleSeries(symbol, market, tf, columns["ts"], o, h, low, c, v, bv)


def funding_events(
    db: duckdb.DuckDBPyConnection, hourly: CandleSeries
) -> tuple[np.ndarray, np.ndarray]:
    columns = db.execute(
        """
        SELECT ts, interval_hours, rate FROM funding_rates
        WHERE symbol = ? AND market = 'um' AND ts >= ? AND ts < ? ORDER BY ts
        """,
        [hourly.symbol, TRAIN - DAY, HOLDOUT],
    ).fetchnumpy()
    ts, hours, rate = (columns[name] for name in ("ts", "interval_hours", "rate"))
    if (
        any(
            np.ma.is_masked(col) or not np.isfinite(col).all()
            for col in columns.values()
        )
        or len(ts) < 2
    ):
        raise ArchiveUnavailable(f"{hourly.name}: funding data unavailable")
    # The archive can report settlement a few milliseconds either side of the published hour.
    interval = np.diff(ts)
    tolerance = FUNDING_TIMESTAMP_TOLERANCE_MS
    if (
        np.any((hours <= 0) | (hours > 24) | (np.abs(rate) >= 0.1))
        or np.any(interval <= 0)
        or np.any(
            (np.abs(interval - hours[:-1] * HOUR) > tolerance)
            & (np.abs(interval - hours[1:] * HOUR) > tolerance)
        )
        or ts[0] > TRAIN
        or HOLDOUT - ts[-1] > hours[-1] * HOUR + tolerance
    ):
        raise ArchiveUnavailable(
            f"{hourly.name}: incomplete or invalid funding schedule"
        )
    marker = np.searchsorted(hourly.ts + HOUR, ts, side="right") - 1
    if np.any(marker < 0):
        raise ArchiveUnavailable(
            f"{hourly.name}: hourly funding price proxy unavailable"
        )
    return ts, rate * hourly.c[marker]


def validated_input(root: Path) -> tuple[dict, dict, str]:
    if not (root / "history.duckdb").is_file():
        raise ArchiveUnavailable("the Binance history database does not exist")
    hasher = hashlib.sha256()
    bars = {"4h": {}, "1d": {}}
    funding = {}

    def record(items: tuple) -> None:
        for arr in items:
            hasher.update(np.asarray(arr, dtype=arr.dtype.newbyteorder("<")).tobytes())

    with duckdb.connect(str(root / "history.duckdb"), read_only=True) as db:
        try:
            check_receipts(db)
            for market, symbols in (("spot", CORE + OTHER), ("um", CORE)):
                for symbol in symbols:
                    for tf in ("4h", "1d"):
                        series = candle_series(db, symbol, market, tf)
                        hasher.update(f"{series.name}:{tf}\n".encode())
                        record(
                            (
                                series.ts,
                                series.o,
                                series.h,
                                series.low,
                                series.c,
                                series.v,
                                series.bv,
                            )
                        )
                        bars[tf][series.name] = series
                    if market == "um":
                        hourly = candle_series(db, symbol, market, "1h")
                        events = funding_events(db, hourly)
                        hasher.update(f"{hourly.name}:funding-weighted-1h\n".encode())
                        record(events)
                        funding[hourly.name] = events
        except duckdb.CatalogException as exc:
            raise ArchiveUnavailable(
                "required Binance kline or funding archive views are missing"
            ) from exc
    return bars, funding, hasher.hexdigest()
