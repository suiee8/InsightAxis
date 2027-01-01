"""Validate trade partitions and derive UTC minute features without filling gaps."""

import argparse
import hashlib
import io
import json
import os
import zipfile
from datetime import date

os.environ.setdefault("POLARS_MAX_THREADS", "3")
import polars as pl
from trade_history import ROOT, SYMBOLS, archive, atomic, run

SCHEMA = {
    "agg_trade_id": pl.Int64,
    "price": pl.Float64,
    "quantity": pl.Float64,
    "first_trade_id": pl.Int64,
    "last_trade_id": pl.Int64,
    "transact_time": pl.Int64,
    "is_buyer_maker": pl.Boolean,
}


def minute_features(frame, day):
    start = (day - date(1970, 1, 1)).days * 86_400_000
    if (
        not frame.height
        or frame.columns != list(SCHEMA)
        or any(frame.null_count().row(0))
    ):
        raise ValueError("empty, missing or unexpected fields")
    t, p, q, first, last, seq, maker = map(
        pl.col,
        [
            "transact_time",
            "price",
            "quantity",
            "first_trade_id",
            "last_trade_id",
            "agg_trade_id",
            "is_buyer_maker",
        ],
    )
    valid = (
        (seq >= 0)
        & (seq.diff().fill_null(1) == 1)
        & (t >= start)
        & (t < start + 86_400_000)
        & (t.diff().fill_null(0) >= 0)
        & (first >= 0)
        & (last >= first)
        & (first > last.shift(1).fill_null(-1))
        & (p > 0)
        & (q > 0)
        & p.is_finite()
        & q.is_finite()
    )
    if not frame.select(valid.all()).item():
        raise ValueError("trade ID, time, price or size violation")
    minutes = (
        frame.group_by((t // 60000 * 60000).alias("open_ms"), maintain_order=True)
        .agg(
            p.first().alias("open"),
            p.max().alias("high"),
            p.min().alias("low"),
            p.last().alias("close"),
            q.sum().alias("volume"),
            (p * q).sum().alias("quote"),
            pl.len().alias("aggregates"),
            q.filter(~maker).sum().alias("buy_volume"),
            q.max().alias("largest_size"),
        )
        .with_columns((pl.col("quote") / pl.col("volume")).alias("vwap"))
    )
    if any(not minutes[c].is_finite().all() for c in ("volume", "quote", "vwap")):
        raise ValueError("non-finite aggregated value")
    return minutes


def stream_minutes(stream, day, block_size=8 * 1024**2):
    if stream.readline(1024).rstrip() != ",".join(SCHEMA).encode():
        raise ValueError("unexpected header")
    chunks = []
    previous = None
    while raw := stream.read(block_size):
        if not raw.endswith(b"\n"):
            raw += stream.readline(1024)
        frame = pl.read_csv(raw, has_header=False, schema=SCHEMA)
        chunk = minute_features(frame, day)
        if previous is None:
            first_id = frame["agg_trade_id"][0]
        else:
            if (
                frame["agg_trade_id"][0] != previous[0] + 1
                or frame["transact_time"][0] < previous[1]
                or frame["first_trade_id"][0] <= previous[2]
            ):
                raise ValueError("trade discontinuity at block boundary")
        previous = (
            frame["agg_trade_id"][-1],
            frame["transact_time"][-1],
            frame["last_trade_id"][-1],
        )
        chunks.append(chunk)
    if not chunks:
        raise ValueError("empty trade file")
    # A minute can span several blocks. Recompute VWAP from summed quantities.
    out = (
        pl.concat(chunks)
        .group_by("open_ms", maintain_order=True)
        .agg(
            pl.col("open").first(),
            pl.col("high").max(),
            pl.col("low").min(),
            pl.col("close").last(),
            pl.col("volume", "quote", "aggregates", "buy_volume").sum(),
            pl.col("largest_size").max(),
        )
        .with_columns((pl.col("quote") / pl.col("volume")).alias("vwap"))
    )
    if out["aggregates"].sum() != previous[0] - first_id + 1 or any(
        not out[c].is_finite().all() for c in ("volume", "quote", "vwap")
    ):
        raise ValueError("invalid aggregate totals")
    return out, first_id, previous[0]


def process(symbol, day):
    path, digest = archive(symbol, day)
    with zipfile.ZipFile(path) as z:
        if (
            z.namelist() != [path.with_suffix(".csv").name]
            or z.infolist()[0].file_size > 1152 * 1024**2
        ):
            raise ValueError("unexpected archive contents")
        with z.open(z.namelist()[0]) as stream:
            features, first_id, last_id = stream_minutes(stream, day)
    buffer = io.BytesIO()
    features.write_parquet(buffer, compression="zstd")
    payload = buffer.getvalue()
    record = dict(
        symbol=symbol,
        day=str(day),
        sha256=digest,
        trades=last_id - first_id + 1,
        first_id=first_id,
        last_id=last_id,
        minutes=features.height,
        minutes_without_trades=1440 - features.height,
        parquet_sha256=hashlib.sha256(payload).hexdigest(),
        compressed_bytes=path.stat().st_size,
    )
    atomic(path.with_suffix(".parquet"), payload)
    atomic(path.with_suffix(".json"), json.dumps(record, sort_keys=True).encode())
    return record


def build(start, end):
    records, expected = run(start, end, process)
    report = dict(
        start=str(start),
        end_exclusive=str(end),
        expected=expected,
        passed=len(records),
        markets={},
    )
    for symbol in SYMBOLS:
        parts = sorted(
            [r for r in records if r["symbol"] == symbol], key=lambda r: r["day"]
        )
        gaps = [
            b["day"]
            for a, b in zip(parts, parts[1:], strict=False)
            if a["last_id"] + 1 != b["first_id"]
        ]
        totals = {
            k: sum(r[k] for r in parts)
            for k in ("trades", "minutes", "minutes_without_trades", "compressed_bytes")
        }
        report["markets"][symbol] = dict(days=len(parts), boundary_gaps=gaps, **totals)
    print(json.dumps(report, indent=2))
    report["partitions"] = records
    atomic(ROOT / f"report-{start}-{end}.json", json.dumps(report, indent=2).encode())
    return len(records) == expected and not any(
        m["boundary_gaps"] for m in report["markets"].values()
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=date.fromisoformat, required=True)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    raise SystemExit(int(not build(args.start, args.end)))
