"""Read Phase 11 candle windows from verified Phase 10 archive receipts."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import duckdb

from .feed_integrity import PRE_HOLDOUT_END_MS, valid_ohlcv
from .store import Bars
from .timeframes import Timeframe

ARCHIVE_MARKET = "binance"
ARCHIVE_TIMEFRAMES = (Timeframe.H4, Timeframe.D1)
ARCHIVE_BARS = 400
ARCHIVE_START = date(2021, 10, 1)
# This is the candle integrity gate in the registered Phase 10 reader.
CANDLE_FLAGS = frozenset(
    {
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
    }
)
SPOT = ("BTC", "ETH", "BNB", "XRP", "SOL", "ADA", "DOGE", "TRX", "LINK", "LTC", "BCH", "AVAX")
MARKETS = (*(f"{base}/USDT" for base in SPOT), "BTC/USDT:USDT", "ETH/USDT:USDT")
PART = re.compile(r"part-[0-9]{5,}\.parquet")
SHA256 = re.compile(r"[a-f0-9]{64}")


class ArchiveUnavailable(ValueError):
    pass


def epoch_ms(value: date) -> int:
    return int(datetime(value.year, value.month, value.day, tzinfo=UTC).timestamp() * 1000)


class EvidenceArchive:
    def __init__(self, root: Path | None, end: date) -> None:
        self.root = root
        self.end = end

    def _database(self) -> Path:
        if self.root is None or not (self.root / "history.duckdb").is_file():
            raise ArchiveUnavailable("No verified Phase 10 store is configured. Set IA_EVIDENCE_DIR.")
        if self.end.day != 1 or epoch_ms(self.end) >= PRE_HOLDOUT_END_MS:
            raise ArchiveUnavailable("The evidence archive end must be a complete month before the holdout.")
        return self.root / "history.duckdb"

    def read(self, venue: str, symbol: str, tf: Timeframe, limit: int | None) -> tuple[Bars, str]:
        if venue != ARCHIVE_MARKET or symbol not in MARKETS or tf not in ARCHIVE_TIMEFRAMES:
            raise ArchiveUnavailable("Verified replay requires an imported Binance market at 4h or 1d.")
        if limit is not None and not 1 <= limit <= ARCHIVE_BARS:
            raise ArchiveUnavailable(f"Evidence windows are limited to {ARCHIVE_BARS} bars.")
        db_path = self._database()
        assert self.root is not None
        market = "um" if ":" in symbol else "spot"
        archived = symbol.split(":")[0].replace("/", "")
        end = epoch_ms(self.end)
        start = epoch_ms(ARCHIVE_START) if limit is None else end - limit * tf.ms
        limit = (end - start) // tf.ms
        if limit <= 0:
            raise ArchiveUnavailable("The archive end precedes the registered candle window.")
        first = datetime.fromtimestamp(start / 1000, UTC).date().replace(day=1)
        scope = f"klines/{market}/{archived}/{tf}"
        parts: list[str] = []
        sources: list[tuple[str, str]] = []
        try:
            with duckdb.connect(
                str(db_path), read_only=True, config={"memory_limit": "256MB", "threads": "2"}
            ) as db:
                month = first
                while month < self.end:
                    key = f"{scope}/{month}"
                    next_month = date(month.year + (month.month == 12), month.month % 12 + 1, 1)
                    receipt = db.execute(
                        """SELECT format, status, report FROM archives
                           WHERE key=? AND date_start=? AND date_end=?""",
                        (key, month, next_month),
                    ).fetchone()
                    if not receipt or receipt[:2] != (2, "imported"):
                        raise ArchiveUnavailable(f"{key}: missing or incompatible format-2 receipt.")
                    report = json.loads(receipt[2])
                    source = report.get("source_sha256", "")
                    if not report.get("verified") or not SHA256.fullmatch(source):
                        raise ArchiveUnavailable(f"{key}: source ZIP checksum was not verified.")
                    bad = sorted(flag for flag in CANDLE_FLAGS if report["flags"].get(flag))
                    if bad:
                        raise ArchiveUnavailable(f"{key}: receipt flagged {', '.join(bad)}.")
                    expected = report["parquet_sha256"]
                    names = list(expected)
                    if not names or any(not PART.fullmatch(name) for name in names):
                        raise ArchiveUnavailable(f"{key}: no valid candle Parquet files were recorded.")
                    files = [self.root / "parquet" / key / name for name in sorted(names)]
                    for file in files:
                        if not file.is_file():
                            raise ArchiveUnavailable(f"{key}: receipt-backed Parquet is missing.")
                        with file.open("rb") as stream:
                            if hashlib.file_digest(stream, "sha256").hexdigest() != expected[file.name]:
                                raise ArchiveUnavailable(f"{key}: Parquet sha256 does not match the receipt.")
                    parts.extend(str(file) for file in files)
                    sources.append((key, source))
                    month = next_month
                rows = db.execute(
                    """SELECT ts,o,h,l,c,v,bv FROM read_parquet(?, hive_partitioning=false)
                       WHERE ts>=? AND ts<? ORDER BY ts""",
                    (parts, start, end),
                ).fetchall()
        except (duckdb.Error, OSError, KeyError, TypeError, json.JSONDecodeError) as exc:
            raise ArchiveUnavailable("The evidence archive or its receipts could not be read.") from exc
        if len(rows) != limit or any(row[0] != start + i * tf.ms for i, row in enumerate(rows)):
            raise ArchiveUnavailable(f"{scope}: expected {limit} continuous bars; found {len(rows)}.")
        bars = Bars.from_rows(rows)
        if not valid_ohlcv(bars):
            raise ArchiveUnavailable(f"{scope}: stored candles have invalid OHLCV.")
        manifest = hashlib.sha256(json.dumps(sources, separators=(",", ":")).encode()).hexdigest()
        return bars, manifest

    def inventory(self) -> list[dict[str, Any]]:
        with duckdb.connect(str(self._database()), read_only=True) as db:
            return [
                {
                    "market": market,
                    "symbol": symbol,
                    "timeframe": tf,
                    "first": first,
                    "end": end,
                    "receipts": count,
                    "checksum_verified": verified,
                    "flagged": flagged,
                }
                for market, symbol, tf, first, end, count, verified, flagged in db.execute(
                    """SELECT market,symbol,timeframe,min(date_start),max(date_end),count(*),
                       count_if(json_extract(report,'$.verified')='true' AND
                                regexp_full_match(json_extract_string(report,'$.source_sha256'), ?)),
                       count_if(list_contains(list_transform(?,
                           lambda flag: COALESCE(TRY_CAST(json_extract(report,'$.flags.' || flag)
                              AS BIGINT), 0) > 0), true))
                       FROM archives WHERE dataset='klines' AND format=2 AND status='imported' AND date_end<=?
                       GROUP BY market,symbol,timeframe ORDER BY market,symbol,timeframe""",
                    (SHA256.pattern, sorted(CANDLE_FLAGS), self.end),
                ).fetchall()
            ]
