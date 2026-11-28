"""Import Binance public archives into a separate, restartable Parquet store."""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import re
import shutil
import tempfile
import time
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from itertools import pairwise
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from zipfile import BadZipFile, ZipFile

import duckdb
import polars as pl

SOURCE = "https://data.binance.vision/data/"
CORE = ("BTCUSDT", "ETHUSDT")
OTHER = (
    "BNBUSDT",
    "XRPUSDT",
    "SOLUSDT",
    "ADAUSDT",
    "DOGEUSDT",
    "TRXUSDT",
    "LINKUSDT",
    "LTCUSDT",
    "BCHUSDT",
    "AVAXUSDT",
)
DATASETS = ("klines", "fundingRate", "metrics", "aggTrades", "liquidationSnapshot")
STEPS = {"1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000}
FUNDING_TIMESTAMP_TOLERANCE_MS = 60_000
DAY = timedelta(days=1)
BATCH = 100_000
FORMAT = 2
DECIMAL = re.compile(r"[+-]?\d+(?:\.(\d+))?(?:[eE]([+-]?\d+))?")
HEADERS = {
    "klines": {"open_time", "open time"},
    "aggTrades": {"agg_trade_id", "aggregate_trade_id", "aggtradeid"},
    "fundingRate": {"calc_time", "funding_time"},
    "metrics": {"create_time"},
    "liquidationSnapshot": {"time"},
}
SCHEMAS = {
    "klines": {
        "ts": pl.Int64,
        "o": pl.Float64,
        "h": pl.Float64,
        "l": pl.Float64,
        "c": pl.Float64,
        "v": pl.Float64,
        "close_us": pl.Int64,
        "quote_v": pl.Float64,
        "trades": pl.Int64,
        "bv": pl.Float64,
        "buy_quote_v": pl.Float64,
    },
    "aggTrades": {
        "id": pl.Int64,
        "price": pl.Float64,
        "qty": pl.Float64,
        "first_id": pl.Int64,
        "last_id": pl.Int64,
        "ts_us": pl.Int64,
        "buyer_is_maker": pl.Boolean,
    },
    "fundingRate": {"ts": pl.Int64, "interval_hours": pl.Int64, "rate": pl.Float64},
    "metrics": {
        "ts": pl.Int64,
        "open_interest": pl.Float64,
        "open_interest_value": pl.Float64,
        "top_trader_count_ratio": pl.Float64,
        "top_trader_sum_ratio": pl.Float64,
        "trader_count_ratio": pl.Float64,
        "taker_volume_ratio": pl.Float64,
    },
    "liquidationSnapshot": {
        "ts": pl.Int64,
        "side": pl.String,
        "order_type": pl.String,
        "time_in_force": pl.String,
        "original_quantity": pl.Float64,
        "price": pl.Float64,
        "average_price": pl.Float64,
        "order_status": pl.String,
        "last_fill_quantity": pl.Float64,
        "filled_quantity": pl.Float64,
    },
}
VIEWS = {
    "klines": "klines",
    "aggTrades": "agg_trades",
    "fundingRate": "funding_rates",
    "metrics": "futures_metrics",
    "liquidationSnapshot": "liquidation_snapshots",
}


@dataclass(frozen=True)
class Partition:
    symbol: str
    market: str
    dataset: str
    interval: str
    start: date
    end: date

    @property
    def key(self) -> str:
        return (
            f"{self.dataset}/{self.market}/{self.symbol}/{self.interval}/{self.start}"
        )

    @property
    def url(self) -> str:
        market = "spot" if self.market == "spot" else "futures/um"
        monthly = self.dataset in ("klines", "fundingRate")
        cadence = "monthly" if monthly else "daily"
        period = self.start.strftime("%Y-%m") if monthly else str(self.start)
        interval = f"/{self.interval}" if self.interval != "none" else ""
        suffix = interval.replace("/", "-")
        return (
            f"{SOURCE}{market}/{cadence}/{self.dataset}/{self.symbol}{interval}/"
            f"{self.symbol}-{self.dataset if not suffix else self.interval}-{period}.zip"
        )


def month_after(d: date) -> date:
    return (d.replace(day=28) + timedelta(days=4)).replace(day=1)


def partitions(
    start: date,
    end: date,
    symbols: tuple[str, ...],
    markets: tuple[str, ...],
    datasets: tuple[str, ...],
    liquidation: tuple[date, date] | None,
) -> Iterator[Partition]:
    for symbol in symbols:
        for market in markets:
            if market == "um" and symbol not in CORE:
                continue
            for dataset in datasets:
                if dataset != "klines" and symbol not in CORE:
                    continue
                if market == "spot" and dataset in (
                    "fundingRate",
                    "metrics",
                    "liquidationSnapshot",
                ):
                    continue
                first, last = start, end
                if dataset == "liquidationSnapshot":
                    if liquidation is None:
                        continue
                    first, last = max(first, liquidation[0]), min(last, liquidation[1])
                intervals = (
                    (("1h", "4h", "1d") if symbol in CORE else ("4h", "1d"))
                    if dataset == "klines"
                    else ("none",)
                )
                for interval in intervals:
                    d = first
                    while d < last:
                        next_d = (
                            month_after(d)
                            if dataset in ("klines", "fundingRate")
                            else d + DAY
                        )
                        yield Partition(symbol, market, dataset, interval, d, next_d)
                        d = next_d


def sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fetch(url: str, destination: Path) -> bool:
    """Only a genuine origin 404 is recorded as missing. Interrupted jobs may retry."""
    for attempt in range(3):
        try:
            with urlopen(url, timeout=45) as src, destination.open("wb") as out:
                shutil.copyfileobj(src, out, length=1024 * 1024)
            return True
        except HTTPError as exc:
            if exc.code == 404:
                return False
            if exc.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (URLError, OSError) as exc:
            # Proxy denials and TLS failures require operator action.
            if "403" in str(exc) or attempt == 2:
                raise
        time.sleep(2 ** (attempt + 1))
    raise AssertionError("unreachable")


def stage_archive_file(directory: Path, url: str, destination: Path) -> bool:
    """Stage one file from a local mirror of the Binance archive's data directory."""
    source = directory / url.removeprefix(SOURCE)
    if not source.is_file():
        raise FileNotFoundError(f"Offline archive file is not staged: {source}")
    shutil.copyfile(source, destination)
    return True


def number(value: str, flags: Counter) -> float:
    parsed = DECIMAL.fullmatch(value)
    if not parsed:
        raise ValueError("invalid decimal")
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("non-finite decimal")
    fraction_digits = len(parsed.group(1) or "") - int(parsed.group(2) or 0)
    if fraction_digits > 18:
        flags["precision_over_18_places"] += 1
    return result


def epoch_ms(d: date) -> int:
    return (d - date(1970, 1, 1)).days * STEPS["1d"]


def timestamp_us(raw: str, spot: bool, d: date) -> int:
    value = int(raw)
    return value if spot and d >= date(2025, 1, 1) else value * 1000


def parse(row: list[str], p: Partition, flags: Counter) -> tuple:
    expected_width = {
        "klines": (12,),
        "aggTrades": (8,) if p.market == "spot" else (7,),
        "fundingRate": (3,),
        "metrics": (8,),
        "liquidationSnapshot": (10,),
    }[p.dataset]
    if len(row) not in expected_width:
        raise ValueError("unexpected number of fields")

    def num(i: int) -> float:
        return number(row[i], flags)

    spot = p.market == "spot"
    if p.dataset == "klines":
        ts_us = timestamp_us(row[0], spot, p.start)
        ts = ts_us // 1000
        o, h, low, c, v = (num(i) for i in range(1, 6))
        close_us = timestamp_us(row[6], spot, p.start)
        qv, trades, bv, bqv = num(7), int(row[8]), num(9), num(10)
        unit = 1 if spot and p.start >= date(2025, 1, 1) else 1000
        if (
            ts_us % (STEPS[p.interval] * 1000)
            or close_us != ts_us + STEPS[p.interval] * 1000 - unit
        ):
            flags["misaligned_bar"] += 1
        if not (
            0 < low <= min(o, c) <= max(o, c) <= h
            and 0 <= bv <= v
            and 0 <= bqv <= qv
            and trades >= 0
        ):
            flags["bad_ohlcv"] += 1
        if low > 0 and h / low > 2:
            flags["large_intrabar_range"] += 1
        return ts, o, h, low, c, v, close_us, qv, trades, bv, bqv
    if p.dataset == "aggTrades":
        maker = row[6].lower()
        if maker not in ("true", "false"):
            raise ValueError("invalid buyer-is-maker flag")
        trade_id, first, last = int(row[0]), int(row[3]), int(row[4])
        price, quantity = num(1), num(2)
        if not (0 <= trade_id and 0 <= first <= last and price > 0 and quantity > 0):
            flags["bad_trade"] += 1
        return (
            trade_id,
            price,
            quantity,
            first,
            last,
            timestamp_us(row[5], spot, p.start),
            maker == "true",
        )
    if p.dataset == "fundingRate":
        ts, interval, rate = int(row[0]), int(row[1]), num(2)
        if not (0 < interval <= 24 and abs(rate) < 0.1):
            flags["unusual_funding"] += 1
        return ts, interval, rate
    if p.dataset == "metrics":
        ts = datetime.strptime(row[0], "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
        metrics = tuple(num(i) if row[i] else None for i in range(2, 8))
        if row[1] != p.symbol or any(x is not None and x < 0 for x in metrics):
            flags["bad_metric"] += 1
        flags["missing_metric_values"] += sum(x is None for x in metrics)
        return (int(ts.timestamp()) * 1000, *metrics)
    result = (
        int(row[0]),
        row[1],
        row[2],
        row[3],
        num(4),
        num(5),
        num(6),
        row[7],
        num(8),
        num(9),
    )
    if row[1] not in ("BUY", "SELL") or min(result[i] for i in (4, 5, 6, 8, 9)) < 0:
        flags["bad_liquidation"] += 1
    return result


def write_batch(rows: list[tuple], p: Partition, output: Path, shard: int) -> None:
    frame = pl.DataFrame(rows, schema=SCHEMAS[p.dataset], orient="row")
    frame = frame.with_columns(
        pl.lit(p.symbol).alias("symbol"),
        pl.lit(p.market).alias("market"),
        pl.lit(p.interval).alias("timeframe"),
    )
    frame.write_parquet(output / f"part-{shard:05}.parquet", compression="zstd")


def convert(archive: Path, output: Path, p: Partition) -> dict:
    """Preserve source order. Flag failed checks before downstream eligibility is assessed."""
    flags: Counter = Counter()
    rows: list[tuple] = []
    shard = valid = 0
    first = previous_ts = previous_id = previous_price = None
    first_id = first_price = None
    first_period = last_period = None
    start, end = epoch_ms(p.start), epoch_ms(p.end)
    flow: dict[int, list[float]] = {}
    metric_timestamps: list[int] = []
    with ZipFile(archive) as zipped:
        files = [name for name in zipped.namelist() if name.lower().endswith(".csv")]
        if len(files) != 1:
            raise ValueError(f"expected exactly one CSV in {p.url}")
        with (
            zipped.open(files[0]) as raw,
            io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as stream,
        ):
            for index, row in enumerate(csv.reader(stream)):
                if not row:
                    continue
                if index == 0 and row[0].strip().lower() in HEADERS[p.dataset]:
                    continue
                try:
                    record = parse(row, p, flags)
                except (ValueError, IndexError, OverflowError):
                    flags["malformed_rows"] += 1
                    continue
                agg = p.dataset == "aggTrades"
                ts = record[5] if agg else record[0]
                scale = 1000 if agg else 1
                trade_id = record[0] if agg else None
                price = (
                    record[1] if agg else (record[4] if p.dataset == "klines" else None)
                )
                if not start * scale <= ts < end * scale:
                    flags["outside_partition"] += 1
                if previous_ts is not None and ts < previous_ts:
                    flags["timestamp_reversals"] += 1
                step = STEPS.get(p.interval) if p.dataset == "klines" else None
                if p.dataset == "metrics":
                    step = 300_000
                    metric_timestamps.append(ts)
                if p.dataset == "fundingRate" and record[1] > 0:
                    step = record[1] * STEPS["1h"]
                if previous_ts is not None and step:
                    if p.dataset == "fundingRate" and last_period:
                        step = min(
                            (last_period, step),
                            key=lambda candidate: abs(ts - previous_ts - candidate),
                        )
                        excess = ts - previous_ts - step - FUNDING_TIMESTAMP_TOLERANCE_MS
                        if excess > 0:
                            flags["missing_intervals"] += (
                                excess + step - 1
                            ) // step
                    elif p.dataset != "metrics" and ts - previous_ts > step:
                        flags["missing_intervals"] += (
                            ts - previous_ts - 1
                        ) // step
                if previous_ts == ts and p.dataset in (
                    "klines",
                    "fundingRate",
                ):
                    flags["duplicate_timestamps"] += 1
                if agg and previous_id is not None:
                    if trade_id <= previous_id:
                        flags["id_repeats_or_reversals"] += 1
                    elif trade_id > previous_id + 1:
                        flags["missing_trade_ids"] += trade_id - previous_id - 1
                if (
                    price
                    and previous_price
                    and min(price, previous_price) > 0
                    and (max(price, previous_price) / min(price, previous_price) > 1.5)
                ):
                    flags["price_jumps_over_50pct"] += 1
                if valid == 0:
                    first, first_id, first_period, first_price = (
                        ts,
                        trade_id,
                        step,
                        price,
                    )
                previous_ts, previous_id, previous_price = ts, trade_id, price
                last_period = step
                if agg and start * 1000 <= ts < end * 1000:
                    bucket = ts // (STEPS["1h"] * 1000) * STEPS["1h"]
                    flow.setdefault(bucket, [0.0, 0.0])[int(record[6])] += record[2]
                rows.append(record)
                valid += 1
                if len(rows) == BATCH:
                    write_batch(rows, p, output, shard)
                    rows.clear()
                    shard += 1
    if rows:
        write_batch(rows, p, output, shard)
    if p.dataset == "metrics" and metric_timestamps:
        ordered_timestamps = sorted(set(metric_timestamps))
        flags["missing_intervals"] = sum(
            (after - before - 1) // 300_000
            for before, after in pairwise(ordered_timestamps)
        )
        flags["duplicate_timestamps"] = (
            len(metric_timestamps) - len(ordered_timestamps)
        )
        first, previous_ts = ordered_timestamps[0], ordered_timestamps[-1]
    expected_step = STEPS.get(p.interval) if p.dataset == "klines" else None
    if p.dataset == "metrics":
        expected_step = 300_000
    if expected_step:
        flags["expected_rows"] = (end - start) // expected_step
        if first is not None:
            flags["missing_partition_edges"] = max(
                0, first - start
            ) // expected_step + (
                max(0, end - previous_ts - expected_step) // expected_step
            )
    if not valid:
        flags["empty_archive"] = 1
    if flow:
        invalid = any(
            flags[k]
            for k in (
                "malformed_rows",
                "outside_partition",
                "timestamp_reversals",
                "bad_trade",
                "id_repeats_or_reversals",
                "missing_trade_ids",
                "precision_over_18_places",
            )
        )
        pl.DataFrame(
            [
                (t, buy, sell, p.symbol, p.market, p.key, not invalid)
                for t, (buy, sell) in sorted(flow.items())
            ],
            schema={
                "ts": pl.Int64,
                "buy": pl.Float64,
                "sell": pl.Float64,
                "symbol": pl.String,
                "market": pl.String,
                "key": pl.String,
                "valid": pl.Boolean,
            },
            orient="row",
        ).write_parquet(output / "flow.parquet", compression="zstd")
    return {
        "rows": valid,
        "shards": shard + bool(rows),
        "first": first,
        "last": previous_ts,
        "first_id": first_id,
        "last_id": previous_id,
        "first_step": first_period,
        "last_step": last_period,
        "first_price": first_price,
        "last_price": previous_price,
        "flags": dict(flags),
    }


def import_partition(
    db: duckdb.DuckDBPyConnection,
    root: Path,
    p: Partition,
    archive_dir: Path | None = None,
) -> str:
    def download(url: str, destination: Path) -> bool:
        if archive_dir is None:
            return fetch(url, destination)
        return stage_archive_file(archive_dir, url, destination)

    final = root / "parquet" / p.key
    saved = db.execute(
        "SELECT status, report FROM archives WHERE key = ? AND format = ?",
        [p.key, FORMAT],
    ).fetchone()
    if saved and saved[0] == "imported":
        report = json.loads(saved[1])
        if sorted(f.name for f in final.glob("*.parquet")) == sorted(
            report["parquet_sha256"]
        ):
            return "resumed"
    with tempfile.TemporaryDirectory(dir=root / ".staging", prefix="archive-") as temp:
        scratch = Path(temp)
        archive = scratch / "archive.zip"
        if not download(p.url, archive):
            status, report = "missing", {}
        else:
            checksum = scratch / "checksum"
            digest = sha256(archive)
            verified = download(p.url + ".CHECKSUM", checksum)
            if verified:
                fields = checksum.read_text(encoding="utf-8").split()
                expected = fields[0].lower() if fields else ""
                if not re.fullmatch(r"[0-9a-f]{64}", expected) or expected != digest:
                    raise ValueError(f"SHA-256 mismatch for {p.url}")
            output = scratch / "parquet"
            output.mkdir()
            report = convert(archive, output, p)
            report.update(
                source_sha256=digest,
                verified=verified,
                transport="offline" if archive_dir is not None else "https",
                parquet_sha256={
                    file.name: sha256(file) for file in sorted(output.iterdir())
                },
            )
            final.parent.mkdir(parents=True, exist_ok=True)
            db.execute("DELETE FROM archives WHERE key = ?", [p.key])
            if final.exists():
                shutil.rmtree(final)
            output.rename(final)
            status = "imported"
        db.execute(
            "INSERT OR REPLACE INTO archives VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                p.key,
                FORMAT,
                p.symbol,
                p.market,
                p.dataset,
                p.interval,
                p.start,
                p.end,
                p.url,
                status,
                json.dumps(report, sort_keys=True),
            ],
        )
        return status


def bind_views(db: duckdb.DuckDBPyConnection, root: Path) -> None:
    for dataset, view in VIEWS.items():
        directory = root / "parquet" / dataset
        if next(directory.rglob("part-*.parquet"), None) is not None:
            pattern = (
                (directory / "*" / "*" / "*" / "*" / "part-*.parquet")
                .as_posix()
                .replace("'", "''")
            )
            db.execute(
                f"CREATE OR REPLACE VIEW {view} AS SELECT * FROM read_parquet('{pattern}', hive_partitioning=false)"
            )
    trades = root / "parquet" / "aggTrades"
    if next(trades.rglob("flow.parquet"), None) is None:
        return
    pattern = (
        (trades / "*" / "*" / "*" / "*" / "flow.parquet").as_posix().replace("'", "''")
    )
    db.execute(f"""CREATE OR REPLACE VIEW hourly_trade_flow AS
        SELECT f.* FROM read_parquet('{pattern}', hive_partitioning=false) f
        JOIN archives a ON f.key = a.key AND a.status = 'imported'""")
    if not db.execute(
        "SELECT 1 FROM duckdb_views() WHERE view_name = 'klines'"
    ).fetchone():
        return
    db.execute("""CREATE OR REPLACE VIEW volume_flow AS
        WITH steps(timeframe, step) AS (VALUES ('1h', 3600000), ('4h', 14400000), ('1d', 86400000)),
        periodic AS (
            SELECT symbol, market, timeframe, step, ts // step * step AS bar_ts,
                sum(buy) AS buy, sum(sell) AS sell, count(*) AS hours, bool_and(valid) AS raw_valid
            FROM hourly_trade_flow CROSS JOIN steps
            GROUP BY symbol, market, timeframe, step, bar_ts
        ), compared AS (
            SELECT k.ts, k.symbol, k.market, k.timeframe, s.step, p.buy, p.sell,
                k.bv AS kline_buy, k.v AS kline_volume,
                abs(p.buy - k.bv) AS buy_discrepancy, abs(p.buy + p.sell - k.v) AS volume_discrepancy,
                coalesce(p.hours = s.step // 3600000 AND p.raw_valid, false) AS complete,
                coalesce(p.hours = s.step // 3600000 AND p.raw_valid
                    AND abs(p.buy - k.bv) <= greatest(1e-8, k.v * 0.005)
                    AND abs(p.buy + p.sell - k.v) <= greatest(1e-8, k.v * 0.005), false) AS matched
            FROM klines k JOIN steps s USING (timeframe)
            LEFT JOIN periodic p ON (p.symbol, p.market, p.timeframe, p.bar_ts) =
                (k.symbol, k.market, k.timeframe, k.ts)
            WHERE k.symbol IN ('BTCUSDT', 'ETHUSDT')
        ), segments AS (
            SELECT *, lag(ts) OVER w AS previous, lag(matched, 1, false) OVER w AS previous_matched
            FROM compared WINDOW w AS (PARTITION BY symbol, market, timeframe ORDER BY ts)
        ), groups AS (
            SELECT *, sum(CAST(NOT matched OR NOT previous_matched OR ts - previous != step AS INTEGER))
                OVER (PARTITION BY symbol, market, timeframe ORDER BY ts ROWS UNBOUNDED PRECEDING) AS segment
            FROM segments
        )
        SELECT ts, symbol, market, timeframe, buy, sell, kline_buy, kline_volume,
            buy_discrepancy, volume_discrepancy, complete, matched,
            CASE WHEN matched THEN buy - sell END AS delta,
            CASE WHEN matched THEN sum(buy - sell)
                OVER (PARTITION BY symbol, market, timeframe, segment ORDER BY ts ROWS UNBOUNDED PRECEDING)
            END AS cvd
        FROM groups""")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/evidence"))
    parser.add_argument(
        "--archive-dir", type=Path, help="Use staged Binance ZIPs and CHECKSUM files"
    )
    parser.add_argument(
        "--list-archives", action="store_true", help="Print archive and checksum URLs"
    )
    parser.add_argument("--start", type=date.fromisoformat, default=date(2021, 10, 1))
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 1, 1))
    parser.add_argument("--symbol", action="append", choices=CORE + OTHER)
    parser.add_argument("--market", action="append", choices=("spot", "um"))
    parser.add_argument("--dataset", action="append", choices=DATASETS)
    parser.add_argument(
        "--liquidation-window",
        nargs=2,
        metavar=("START", "END"),
        type=date.fromisoformat,
    )
    args = parser.parse_args()
    if not (args.start < args.end and args.start.day == args.end.day == 1):
        parser.error(
            "start and end must be ordered month boundaries, with an exclusive end"
        )
    if (
        args.liquidation_window
        and args.liquidation_window[0] >= args.liquidation_window[1]
    ):
        parser.error("liquidation window must have an exclusive end after its start")
    if args.dataset == ["liquidationSnapshot"] and not args.liquidation_window:
        parser.error("liquidation snapshots require an explicit archive window")
    plan = list(
        partitions(
            args.start,
            args.end,
            tuple(dict.fromkeys(args.symbol or CORE + OTHER)),
            tuple(dict.fromkeys(args.market or ("spot", "um"))),
            tuple(dict.fromkeys(args.dataset or DATASETS)),
            args.liquidation_window,
        )
    )
    if not plan:
        parser.error("the selected markets and datasets produce no archive partitions")
    if args.list_archives:
        for p in plan:
            print(p.url)
            print(p.url + ".CHECKSUM")
        return 0
    archive_dir = args.archive_dir.resolve() if args.archive_dir is not None else None
    if archive_dir is not None and not archive_dir.is_dir():
        parser.error(f"archive directory does not exist: {archive_dir}")
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(
        str(root / "history.duckdb"), config={"memory_limit": "512MB", "threads": "2"}
    ) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS archives(
            key VARCHAR PRIMARY KEY, format INTEGER, symbol VARCHAR, market VARCHAR, dataset VARCHAR,
            timeframe VARCHAR, date_start DATE, date_end DATE, url VARCHAR, status VARCHAR, report JSON
        )""")
        previous = db.execute(
            "SELECT DISTINCT format FROM archives WHERE format <> ? ORDER BY format",
            [FORMAT],
        ).fetchall()
        if previous:
            parser.error(
                f"the archive root contains receipt format {previous[0][0]}; choose a new --root for format {FORMAT}"
            )
        staging = root / ".staging"
        staging.mkdir(exist_ok=True)
        for orphan in staging.glob("archive-*"):
            if orphan.is_dir() and not orphan.is_symlink():
                shutil.rmtree(orphan)
        counts: Counter = Counter()
        try:
            for i, p in enumerate(plan, 1):
                try:
                    status = import_partition(db, root, p, archive_dir)
                except (OSError, ValueError, BadZipFile) as exc:
                    print(f"[{i}/{len(plan)}] {p.key}: {exc}", flush=True)
                    return 1
                counts[status] += 1
                print(f"[{i}/{len(plan)}] {p.key}: {status}", flush=True)
        finally:
            bind_views(db, root)
        print(json.dumps(dict(counts), sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
