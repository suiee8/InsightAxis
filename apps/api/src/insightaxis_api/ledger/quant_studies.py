"""Durable paper experiments on the four analysis intervals."""

from __future__ import annotations

import sqlite3
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Any

from insightaxis_api import record_json

from ..market_scope import MARKETS
from ..provenance import json_sha256
from ..timeframes import Timeframe, last_closed_open
from . import adaptive
from .manual_perp import SCHEMA as MANUAL_SCHEMA
from .resolve import HORIZON_BARS
from .shadow_policy import ADMISSION_MS, STUDY_HASH

INTERVALS = (Timeframe.M15, Timeframe.H1, Timeframe.H4, Timeframe.D1)
PROTOCOL = {"version": 1, "reference": STUDY_HASH, "horizon": HORIZON_BARS,
            "ranking": "structural targets; ridge net R and calibrated ridge logistic",
            "features": ("confidence", "volatility", "trend", "return", "vol_ratio", "risk_pct", "gross_rr"),
            "selection": "positive lower 95% calibration bound at doubled costs; maximum mean stress R"}
MAX_LOCAL_BYTES = 512 * 1024**2
SCHEMA = """
CREATE TABLE IF NOT EXISTS perp_journal (
    id TEXT PRIMARY KEY, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
    captured INTEGER NOT NULL, body BLOB NOT NULL, tracked INTEGER, outcome BLOB
);
CREATE TABLE IF NOT EXISTS quant_studies (
    id TEXT PRIMARY KEY, engine TEXT NOT NULL, timeframe TEXT NOT NULL, started INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quant_observations (
    study TEXT NOT NULL REFERENCES quant_studies(id), symbol TEXT NOT NULL, close_at INTEGER NOT NULL,
    retry_at INTEGER NOT NULL DEFAULT 0, lease TEXT, captured_at INTEGER, data BLOB,
    settled_at INTEGER, outcome BLOB, detail TEXT,
    PRIMARY KEY (study, symbol, close_at)
);
CREATE INDEX IF NOT EXISTS quant_pending ON quant_observations(study,captured_at,retry_at);
CREATE INDEX IF NOT EXISTS quant_due ON quant_observations(retry_at) WHERE captured_at IS NOT NULL AND settled_at IS NULL;
CREATE TABLE IF NOT EXISTS quant_trials (
    id TEXT PRIMARY KEY, study TEXT NOT NULL REFERENCES quant_studies(id), symbol TEXT NOT NULL,
    evaluated_at INTEGER NOT NULL, manifest BLOB NOT NULL, result BLOB NOT NULL,
    UNIQUE(study,symbol)
);
CREATE TABLE IF NOT EXISTS quant_progress (
    study TEXT NOT NULL REFERENCES quant_studies(id), symbol TEXT NOT NULL, counts BLOB NOT NULL,
    PRIMARY KEY (study, symbol)
);
"""


def decode(value: bytes | None) -> Any:
    return record_json.loads(value) if value else None


def settlement_time(captured_at: int, timeframe: Timeframe) -> int:
    return (captured_at // timeframe.ms + 1 + HORIZON_BARS) * timeframe.ms + 15_000


class QuantStudies:
    def __init__(self, path: Path):
        self.path = path
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA + MANUAL_SCHEMA + adaptive.SCHEMA)

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            yield db

    def claim(self, engine: str, now: int) -> dict | None:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0] >= MAX_LOCAL_BYTES:
                return None
            work = []
            for timeframe in INTERVALS:
                study = json_sha256([engine, timeframe, PROTOCOL])
                close = last_closed_open(timeframe, now, 15_000) + timeframe.ms
                started = now - now % timeframe.ms if close >= now - ADMISSION_MS else close + timeframe.ms
                db.execute("INSERT OR IGNORE INTO quant_studies VALUES (?,?,?,?)", (study, engine, timeframe, started))
                for market in MARKETS:
                    symbol = market["symbol"]
                    first = db.execute("SELECT started FROM quant_studies WHERE id=?", (study,)).fetchone()[0]
                    last = db.execute("SELECT MAX(close_at) FROM quant_observations WHERE study=? AND symbol=?",
                                      (study, symbol)).fetchone()[0]
                    begin = max(first, (last + timeframe.ms) if last else first)
                    # A restart reconstructs missed closes without reading historical market data.
                    db.executemany(
                        "INSERT OR IGNORE INTO quant_observations(study,symbol,close_at) VALUES (?,?,?)",
                        ((study, symbol, value) for value in range(begin, close + 1, timeframe.ms)),
                    )
                    if begin > close and last is None:
                        db.execute("INSERT OR IGNORE INTO quant_observations(study,symbol,close_at) VALUES (?,?,?)",
                                   (study, symbol, begin))
                    if 0 <= now - close <= ADMISSION_MS:
                        work.append((study, symbol, close, timeframe, market["venue"]))
            # Give any lease owner time to finish. The 4h legacy loop has its own lease.
            active = db.execute("SELECT 1 FROM quant_observations WHERE captured_at IS NULL AND lease IS NOT NULL AND retry_at>? LIMIT 1", (now,)).fetchone()
            if active:
                return None
            for study, symbol, close, timeframe, venue in sorted(work, key=lambda w: (w[2], -w[3].ms)):
                lease = uuid.uuid4().hex
                changed = db.execute("""UPDATE quant_observations SET lease=?,retry_at=?
                    WHERE study=? AND symbol=? AND close_at=? AND captured_at IS NULL AND retry_at<=?""",
                    (lease, now + 90_000, study, symbol, close, now)).rowcount
                if changed:
                    return {"study": study, "symbol": symbol, "close_at": close, "timeframe": timeframe,
                            "venue": venue, "lease": lease}
        return None

    def finish(self, lease: str, body: dict | None, now: int) -> bool:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""SELECT o.*,s.timeframe,s.engine FROM quant_observations o JOIN quant_studies s ON s.id=o.study
                WHERE lease=? AND captured_at IS NULL AND retry_at>=?""", (lease, now)).fetchone()
            if not row:
                return False
            timeframe = Timeframe(row["timeframe"])
            close = row["close_at"]
            if body is None or body["as_of"] + timeframe.ms != close:
                db.execute("UPDATE quant_observations SET lease=NULL,retry_at=?,detail='feed_unavailable' WHERE lease=?",
                           (now + 20_000, lease))
                return False
            from .quant_scoring import score

            body["context"].setdefault("relative_return", None)
            body["context"]["available_at"] = now
            on_time = close <= now <= close + ADMISSION_MS
            trial = self.trial(db, row["study"], row["symbol"], close) if on_time else None
            assessment = score(body, trial) if on_time else {"status": "late_capture", "context": body["context"]}
            if on_time and body["context"].get("status") != "analysis_unavailable":
                adaptive.record(db, row["engine"], timeframe.value, row["symbol"], body, now)
            earliest = settlement_time(now, timeframe)
            db.execute("""UPDATE quant_observations SET lease=NULL,captured_at=?,retry_at=?,data=?,detail=?
                WHERE lease=?""", (now, earliest, record_json.dumps(body | {"assessment": assessment}),
                                    "on_time" if on_time else "late", lease))
            return True

    @staticmethod
    def trial(db: sqlite3.Connection, study: str, symbol: str, before: int) -> dict | None:
        row = db.execute("SELECT result FROM quant_trials WHERE study=? AND symbol=? AND evaluated_at<?",
                         (study, symbol, before)).fetchone()
        return decode(row[0]) if row else None

    def assessment(self, symbol: str, timeframe: Timeframe, as_of: int) -> dict:
        close = as_of + timeframe.ms
        with self.connect() as db:
            row = db.execute("""SELECT o.data,o.captured_at,s.id FROM quant_observations o JOIN quant_studies s ON s.id=o.study
                WHERE symbol=? AND timeframe=? AND close_at=? AND data IS NOT NULL ORDER BY s.started DESC LIMIT 1""",
                (symbol, timeframe, close)).fetchone()
            if row:
                return decode(row["data"])["assessment"] | {"close_at": close, "captured_at": row["captured_at"], "study": row["id"]}
            remaining = close + ADMISSION_MS - int(time.time() * 1000)
            if remaining < 0:
                return {"status": "missed_capture", "close_at": close}
            return {"status": "awaiting_capture", "close_at": close, "remaining_ms": remaining}

    def summary(self) -> list[dict]:
        now = int(time.time() * 1000)
        with self.connect() as db:
            rows = db.execute("""
                SELECT s.id AS study,s.timeframe,o.symbol,MAX(o.close_at) AS last_close,
                COUNT(o.captured_at) AS captured,COUNT(o.settled_at) AS settled,
                SUM(CASE WHEN json_extract(CAST(o.outcome AS TEXT),'$.challenger.acted')=1 THEN 1 ELSE 0 END) AS paper_trades,
                SUM(CASE WHEN o.close_at+?<? AND (o.captured_at IS NULL OR o.captured_at>o.close_at+?) THEN 1 ELSE 0 END) AS missed,
                MIN(CASE WHEN o.settled_at IS NULL THEN o.captured_at END) AS oldest_pending_capture,
                t.result AS trial,p.counts AS fold_counts FROM quant_studies s JOIN quant_observations o ON s.id=o.study
                LEFT JOIN quant_trials t ON t.study=s.id AND t.symbol=o.symbol
                LEFT JOIN quant_progress p ON p.study=s.id AND p.symbol=o.symbol GROUP BY s.id,o.symbol
                ORDER BY s.started DESC,s.timeframe,o.symbol""", (ADMISSION_MS, now, ADMISSION_MS))
            results = []
            for row in rows:
                values = dict(row)
                oldest = values.pop("oldest_pending_capture")
                values["earliest_pending_settlement"] = settlement_time(oldest, Timeframe(row["timeframe"])) if oldest else None
                values["trial"] = project_trial(decode(row["trial"]))
                values["fold_counts"] = decode(row["fold_counts"]) or [0, 0, 0]
                results.append(values)
            return results

    def due(self, now: int) -> list[dict]:
        with self.connect() as db:
            return [dict(row) | {"data": decode(row["data"])} for row in db.execute("""SELECT o.*,s.timeframe
                FROM quant_observations o JOIN quant_studies s ON s.id=o.study WHERE o.captured_at IS NOT NULL
                AND o.settled_at IS NULL AND o.retry_at<=? ORDER BY o.retry_at LIMIT 8""", (now,))]

    def settle(self, row: dict, now: int, outcome: dict | None) -> None:
        with self.connect() as db:
            db.execute("""UPDATE quant_observations SET retry_at=?,settled_at=?,outcome=?
                WHERE study=? AND symbol=? AND close_at=? AND settled_at IS NULL""",
                (now + 900_000, now if outcome else None, record_json.dumps(outcome) if outcome else None,
                 row["study"], row["symbol"], row["close_at"]))


def project_trial(trial: dict | None) -> dict | None:
    if trial:
        return {key: trial[key] for key in ("status", "id", "counts", "validation")}
    return None
