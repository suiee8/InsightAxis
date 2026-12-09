"""OHLCV store on DuckDB, with Parquet export.

Only closed bars are stored. A ``coverage`` table records which time ranges have been
fetched from the upstream provider, so ranges with no bars (before a listing, outside
trading sessions, exchange outages) are not re-fetched on every request.

DuckDB connections are not safe for concurrent use from several threads, so every call
goes through one connection guarded by a lock. Callers in async code use the ``a*``
wrappers, which run the work in a thread.
"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TypeVar

import duckdb
import numpy as np
import pandas as pd

T = TypeVar("T")

SCHEMA = """
CREATE TABLE IF NOT EXISTS candles (
  venue VARCHAR NOT NULL,
  symbol VARCHAR NOT NULL,
  tf VARCHAR NOT NULL,
  ts BIGINT NOT NULL,
  o DOUBLE NOT NULL,
  h DOUBLE NOT NULL,
  l DOUBLE NOT NULL,
  c DOUBLE NOT NULL,
  v DOUBLE NOT NULL,
  bv DOUBLE,
  PRIMARY KEY (venue, symbol, tf, ts)
);
CREATE TABLE IF NOT EXISTS coverage (
  venue VARCHAR NOT NULL,
  symbol VARCHAR NOT NULL,
  tf VARCHAR NOT NULL,
  start_ts BIGINT NOT NULL,
  end_ts BIGINT NOT NULL
);
"""


@dataclass(frozen=True)
class Bars:
    """Columnar closed bars, ascending by ``ts``.

    ``bv`` is the taker-buy volume in base units, for venues that report it (Binance). It is NaN where the
    venue does not say. It is never estimated.
    """

    ts: np.ndarray
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray  # noqa: E741
    c: np.ndarray
    v: np.ndarray
    bv: np.ndarray | None = None

    def __len__(self) -> int:
        return int(self.ts.shape[0])

    def buy_volume(self) -> np.ndarray:
        """``bv`` with NaN where unknown (always an array)."""
        return self.bv if self.bv is not None else np.full(len(self), np.nan)

    @staticmethod
    def empty() -> Bars:
        z = np.empty(0, dtype=np.float64)
        return Bars(np.empty(0, dtype=np.int64), z, z, z, z, z, z)

    @staticmethod
    def from_rows(rows: Sequence[Sequence[float]]) -> Bars:
        """Rows are ``[ts, o, h, l, c, v]`` or ``[ts, o, h, l, c, v, buy_volume]``."""
        if not rows:
            return Bars.empty()
        a = np.asarray([list(r[:6]) for r in rows], dtype=np.float64)
        bv = np.asarray(
            [float(r[6]) if len(r) > 6 and r[6] is not None else np.nan for r in rows], dtype=np.float64
        )
        return Bars(a[:, 0].astype(np.int64), a[:, 1], a[:, 2], a[:, 3], a[:, 4], a[:, 5], bv)


def merge_intervals(intervals: list[tuple[int, int]], step: int) -> list[tuple[int, int]]:
    """Merge closed intervals that overlap or touch (gap <= one bar)."""
    out: list[tuple[int, int]] = []
    for s, e in sorted(intervals):
        if out and s <= out[-1][1] + step:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def missing_ranges(covered: list[tuple[int, int]], start: int, end: int, step: int) -> list[tuple[int, int]]:
    """Sub-ranges of [start, end] (bar open times, inclusive) not inside ``covered``."""
    gaps: list[tuple[int, int]] = []
    cur = start
    for s, e in merge_intervals(covered, step):
        if e < cur:
            continue
        if s > end:
            break
        if s > cur:
            gaps.append((cur, min(end, s - step)))
        cur = max(cur, e + step)
        if cur > end:
            break
    if cur <= end:
        gaps.append((cur, end))
    return gaps


class CandleStore:
    def __init__(self, path: str | Path) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._con = duckdb.connect(self.path)
        self._lock = threading.Lock()
        self._con.execute(SCHEMA)
        self._migrate()

    def _migrate(self) -> None:
        """Add the buy-volume column to a store made before it existed.

        Bars stored earlier have no buy volume and their coverage says "already fetched", so they would
        never be refetched. Binance history (the only source of buy volume) is therefore dropped once;
        it is a cache and is fetched again on demand.
        """
        cols = {r[1] for r in self._con.execute("PRAGMA table_info(candles)").fetchall()}
        if "bv" in cols:
            return
        self._con.execute("ALTER TABLE candles ADD COLUMN bv DOUBLE")
        self._con.execute("DELETE FROM candles WHERE venue = 'binance'")
        self._con.execute("DELETE FROM coverage WHERE venue = 'binance'")

    def _run(self, fn: Callable[[duckdb.DuckDBPyConnection], T]) -> T:
        # DuckDB 2.x refuses new work on a connection that still holds an unfinished result
        # (e.g. an INSERT's row count nobody fetched), so each operation gets its own cursor.
        with self._lock:
            cur = self._con.cursor()
            try:
                return fn(cur)
            finally:
                cur.close()

    async def _arun(self, fn: Callable[[duckdb.DuckDBPyConnection], T]) -> T:
        return await asyncio.to_thread(self._run, fn)

    # ---- candles ------------------------------------------------------------------------

    def upsert(self, venue: str, symbol: str, tf: str, bars: Bars) -> int:
        if len(bars) == 0:
            return 0
        df = pd.DataFrame(
            {
                "ts": bars.ts,
                "o": bars.o,
                "h": bars.h,
                "l": bars.l,
                "c": bars.c,
                "v": bars.v,
                "bv": bars.buy_volume(),
            }
        )
        df = df.drop_duplicates("ts", keep="last")

        def go(con: duckdb.DuckDBPyConnection) -> int:
            con.register("incoming", df)
            try:
                con.execute(
                    "INSERT OR REPLACE INTO candles SELECT ?, ?, ?, ts, o, h, l, c, v, "
                    "CASE WHEN isnan(bv) THEN NULL ELSE bv END FROM incoming",
                    [venue, symbol, tf],
                )
            finally:
                con.unregister("incoming")
            return len(df)

        return self._run(go)

    def read(self, venue: str, symbol: str, tf: str, start: int, end: int, limit: int | None = None) -> Bars:
        """Closed bars with start <= ts <= end. With ``limit``, the *latest* ``limit`` of them."""

        def go(con: duckdb.DuckDBPyConnection) -> Bars:
            where = "venue=? AND symbol=? AND tf=? AND ts BETWEEN ? AND ?"
            if limit is None:
                q = f"SELECT ts, o, h, l, c, v, bv FROM candles WHERE {where} ORDER BY ts"  # noqa: S608 - constant SQL
                params: list[object] = [venue, symbol, tf, start, end]
            else:
                q = (
                    f"SELECT * FROM (SELECT ts, o, h, l, c, v, bv FROM candles WHERE {where} "  # noqa: S608 - constant SQL
                    "ORDER BY ts DESC LIMIT ?) ORDER BY ts"
                )
                params = [venue, symbol, tf, start, end, limit]
            arr = con.execute(q, params).fetchnumpy()
            if len(arr["ts"]) == 0:
                return Bars.empty()
            return Bars(
                np.asarray(arr["ts"], dtype=np.int64),
                np.asarray(arr["o"], dtype=np.float64),
                np.asarray(arr["h"], dtype=np.float64),
                np.asarray(arr["l"], dtype=np.float64),
                np.asarray(arr["c"], dtype=np.float64),
                np.asarray(arr["v"], dtype=np.float64),
                np.asarray(
                    np.ma.filled(np.ma.asarray(arr["bv"], dtype=np.float64), np.nan), dtype=np.float64
                ),
            )

        return self._run(go)

    def last_close(self, venue: str, symbol: str, tf: str, duration_ms: int) -> int | None:
        def go(con: duckdb.DuckDBPyConnection) -> int | None:
            row = con.execute(
                "SELECT max(ts) FROM candles WHERE venue=? AND symbol=? AND tf=?",
                [venue, symbol, tf],
            ).fetchone()
            return int(row[0]) + duration_ms if row and row[0] is not None else None

        return self._run(go)

    def count(self, venue: str | None = None) -> int:
        def go(con: duckdb.DuckDBPyConnection) -> int:
            if venue is None:
                row = con.execute("SELECT count(*) FROM candles").fetchone()
            else:
                row = con.execute("SELECT count(*) FROM candles WHERE venue=?", [venue]).fetchone()
            return int(row[0]) if row else 0

        return self._run(go)

    # ---- coverage -----------------------------------------------------------------------

    def covered(self, venue: str, symbol: str, tf: str) -> list[tuple[int, int]]:
        def go(con: duckdb.DuckDBPyConnection) -> list[tuple[int, int]]:
            rows = con.execute(
                "SELECT start_ts, end_ts FROM coverage WHERE venue=? AND symbol=? AND tf=? ORDER BY start_ts",
                [venue, symbol, tf],
            ).fetchall()
            return [(int(s), int(e)) for s, e in rows]

        return self._run(go)

    def add_coverage(self, venue: str, symbol: str, tf: str, start: int, end: int, step: int) -> None:
        if end < start:
            return

        def go(con: duckdb.DuckDBPyConnection) -> None:
            rows = con.execute(
                "SELECT start_ts, end_ts FROM coverage WHERE venue=? AND symbol=? AND tf=?",
                [venue, symbol, tf],
            ).fetchall()
            merged = merge_intervals([(int(s), int(e)) for s, e in rows] + [(start, end)], step)
            con.execute("BEGIN TRANSACTION")
            try:
                con.execute("DELETE FROM coverage WHERE venue=? AND symbol=? AND tf=?", [venue, symbol, tf])
                con.executemany(
                    "INSERT INTO coverage VALUES (?, ?, ?, ?, ?)",
                    [[venue, symbol, tf, s, e] for s, e in merged],
                )
                con.execute("COMMIT")
            except Exception:
                con.execute("ROLLBACK")
                raise

        self._run(go)

    # ---- maintenance --------------------------------------------------------------------

    def export_parquet(self, out_dir: str | Path) -> Path:
        """Hive-partitioned Parquet copy of all candles: venue=/tf=/part-*.parquet (zstd)."""
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        target = out.as_posix().replace("'", "''")

        def go(con: duckdb.DuckDBPyConnection) -> None:
            con.execute(
                f"COPY (SELECT * FROM candles ORDER BY venue, tf, symbol, ts) TO '{target}' "  # noqa: S608 - path is local config
                "(FORMAT PARQUET, PARTITION_BY (venue, tf), COMPRESSION ZSTD, OVERWRITE_OR_IGNORE TRUE)"
            )

        self._run(go)
        return out

    def close(self) -> None:
        with self._lock:
            self._con.close()

    # ---- async wrappers -----------------------------------------------------------------

    async def aupsert(self, venue: str, symbol: str, tf: str, bars: Bars) -> int:
        return await asyncio.to_thread(self.upsert, venue, symbol, tf, bars)

    async def aread(
        self, venue: str, symbol: str, tf: str, start: int, end: int, limit: int | None = None
    ) -> Bars:
        return await asyncio.to_thread(self.read, venue, symbol, tf, start, end, limit)

    async def acovered(self, venue: str, symbol: str, tf: str) -> list[tuple[int, int]]:
        return await asyncio.to_thread(self.covered, venue, symbol, tf)

    async def aadd_coverage(self, venue: str, symbol: str, tf: str, start: int, end: int, step: int) -> None:
        await asyncio.to_thread(self.add_coverage, venue, symbol, tf, start, end, step)
