"""UTC epoch milliseconds. Inputs are finalized OHLCV only."""

from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

MS = {"15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000, "1w": 604_800_000}
FIELDS = ["o", "h", "l", "c", "v"]


def validate(frame, interval=None):
    if "closed" in frame and not frame.closed.eq(True).fillna(False).all():
        raise ValueError("forming bar")
    x = frame[["close_time", *FIELDS]].drop_duplicates().sort_values("close_time").reset_index(drop=True)
    if x.empty or not pd.api.types.is_integer_dtype(x.close_time) or x.close_time.duplicated().any():
        raise ValueError("empty, noninteger or conflicting close times")
    if interval and not x.close_time.diff().dropna().eq(interval).all():
        raise ValueError("gap in continuous market")
    if (
        not np.isfinite(x.to_numpy()).all()
        or (x.l <= 0).any()
        or (x.v < 0).any()
        or (x.h < x[["o", "c"]].max(axis=1)).any()
        or (x.l > x[["o", "c"]].min(axis=1)).any()
    ):
        raise ValueError("bad OHLCV")
    return x.astype(dict.fromkeys(FIELDS, "float64"))


def archive(root, symbol, timeframe, start, stop):
    """Phase 23 files use open timestamps. Stop is an inclusive close boundary."""
    glob = Path(root) / symbol / timeframe / "*" / "*" / "*.parquet"
    with duckdb.connect() as db:
        frame = db.execute(
            """SELECT ts + ? AS close_time, o,h,l,c,v FROM read_parquet(?)
               WHERE ts >= ? AND ts < ? AND symbol = ? AND timeframe = ?""",
            [MS[timeframe], str(glob), start, stop, symbol, timeframe],
        ).df()
    out = validate(frame, MS[timeframe])
    if out.close_time.iloc[0] != start + MS[timeframe] or out.close_time.iloc[-1] != stop:
        raise ValueError("incomplete archive edges")
    return out


def partition(root, frame, asset, asset_class, timeframe):
    """Write a new immutable snapshot per instrument/timeframe, partitioned by UTC year."""
    path = Path(root) / asset / timeframe
    if any(not part or part in (".", "..") or Path(part).name != part for part in (asset, timeframe)):
        raise ValueError("invalid path component")
    x = validate(frame)
    x["year"] = pd.to_datetime(x.close_time - 1, unit="ms", utc=True).dt.year
    x["asset"], x["asset_class"], x["timeframe"] = asset, asset_class, timeframe
    path.mkdir(parents=True, exist_ok=False)
    with duckdb.connect() as db:
        db.register("candles", x)
        db.execute("COPY candles TO ? (FORMAT parquet, PARTITION_BY (year), COMPRESSION zstd)", [str(path)])


def read(root, asset, timeframe, start=0, stop=2**62):
    path = Path(root) / asset / timeframe / "year=*" / "*.parquet"
    with duckdb.connect() as db:
        frame = db.execute(
            """SELECT * FROM read_parquet(?) WHERE close_time > ? AND close_time <= ?
               AND asset = ? AND timeframe = ? ORDER BY close_time""",
            [str(path), start, stop, asset, timeframe],
        ).df()
    if frame.asset_class.nunique() != 1:
        raise ValueError("missing or inconsistent class")
    return validate(frame), frame.asset_class.iloc[0]


def aggregate(x, base, higher):
    """Complete UTC buckets only. Weekly closes are Monday 00:00 UTC."""
    step, width = MS[base], MS[higher]
    if width <= step or width % step or (x.close_time % step).any():
        raise ValueError("incompatible grid")
    offset = 4 * MS["1d"] if higher == "1w" else 0
    end = ((x.close_time - offset - 1) // width + 1) * width + offset
    g = x.groupby(end)
    result = g.agg({"o": "first", "h": "max", "l": "min", "c": "last", "v": "sum"})
    return result.loc[g.size() == width // step].reset_index()


def information_bars(x, threshold, mode):
    """Whole source bars. An unfinished final bucket is never available."""
    if mode not in ("volume", "dollar") or not np.isfinite(threshold) or threshold <= 0:
        raise ValueError("invalid clock")
    rows, mass, first = [], 0.0, 0
    for i, r in enumerate(x.itertuples(index=False)):
        mass += r.v * (r.c if mode == "dollar" else 1.0)
        if mass >= threshold:
            chunk = x.iloc[first : i + 1]
            rows.append((r.close_time, chunk.o.iloc[0], chunk.h.max(), chunk.l.min(), r.c, chunk.v.sum()))
            first, mass = i + 1, 0.0
    return pd.DataFrame(rows, columns=["close_time", *FIELDS])


def align(lower, higher, name):
    """Keep the actual source timestamp for diagnostics. No backfill during warm-up."""
    key = name + "_close_time"
    return pd.merge_asof(
        lower,
        higher.add_prefix(name + "_"),
        left_on="close_time",
        right_on=key,
        direction="backward",
        allow_exact_matches=True,
    )
