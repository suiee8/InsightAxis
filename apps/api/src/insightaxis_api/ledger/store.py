"""SQLite storage for the verdict ledger, alert rules, fired alerts and push subscriptions."""

from __future__ import annotations

import hashlib
import sqlite3
import threading
import time
import uuid
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path
from typing import Any

from insightaxis_api import record_json

from ..feed_integrity import HOLDOUT_END_MS
from ..market_scope import active_market
from ..provenance import json_sha256
from ..store import CandleStore
from ..timeframes import Timeframe, last_closed_open
from .dossier_schema import UP as DOSSIER_SCHEMA
from .replay import cost_r

SCHEMA = """
CREATE TABLE IF NOT EXISTS ledger (
  verdict_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  symbol TEXT NOT NULL, venue TEXT NOT NULL, timeframe TEXT NOT NULL,
  bias TEXT NOT NULL, confidence TEXT NOT NULL, source TEXT NOT NULL,
  provider_label TEXT, model TEXT, packet_hash TEXT NOT NULL,
  side TEXT, entry REAL, stop REAL, target1 REAL, rr1 REAL, invalidation REAL,
  horizon_bars INTEGER NOT NULL,
  status TEXT NOT NULL,            -- open | resolved | no_plan
  outcome TEXT,                    -- tp | sl | invalidated | expired
  exit_price REAL, exit_ts INTEGER, r REAL, ambiguous INTEGER NOT NULL DEFAULT 0,
  bars_seen INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER, resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS replay_pools (
  timeframe TEXT PRIMARY KEY,
  body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collection_annotations (
  verdict_id TEXT PRIMARY KEY REFERENCES ledger (verdict_id),
  tags TEXT NOT NULL,
  notes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_status ON ledger (status, created_at);
CREATE TABLE IF NOT EXISTS paper_positions (
  verdict_id TEXT PRIMARY KEY REFERENCES ledger (verdict_id),
  replay_id TEXT NOT NULL,
  gross_risk REAL NOT NULL,
  stop_risk REAL NOT NULL,
  net_r REAL
);
CREATE TABLE IF NOT EXISTS paper_revision (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), revision INTEGER NOT NULL);
INSERT OR IGNORE INTO paper_revision VALUES (1, 0);
CREATE INDEX IF NOT EXISTS paper_replay ON paper_positions (replay_id);
CREATE TABLE IF NOT EXISTS paper_watch (
  venue TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
  enabled INTEGER NOT NULL, started_at INTEGER NOT NULL, last_bar INTEGER NOT NULL,
  checked_at INTEGER NOT NULL, missed_bars INTEGER NOT NULL DEFAULT 0,
  last_kind TEXT, last_error TEXT, last_verdict_id TEXT,
  lease_id TEXT, lease_until INTEGER, lease_bar INTEGER,
  PRIMARY KEY (venue, symbol, timeframe)
);
CREATE TABLE IF NOT EXISTS paper_catchup (
  venue TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
  bar INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'catch_up'),
  PRIMARY KEY (venue, symbol, timeframe, bar)
);
CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  venue TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
  params TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  repeat TEXT NOT NULL DEFAULT 'once',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_fired_at INTEGER,
  fired_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id TEXT, at INTEGER NOT NULL,
  kind TEXT NOT NULL, symbol TEXT NOT NULL, venue TEXT NOT NULL, timeframe TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, price REAL,
  delivered TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS run_provenance (
  run_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  request TEXT NOT NULL,
  provenance TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS replay_runs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  venue TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
  fingerprint TEXT NOT NULL, agent_version TEXT NOT NULL,
  fee_bps REAL NOT NULL, slippage_bps REAL NOT NULL,
  first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL, split_ts INTEGER NOT NULL,
  decisions INTEGER NOT NULL, trades INTEGER NOT NULL,
  summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS replay_by_market ON replay_runs (venue, symbol, timeframe, created_at DESC);
CREATE TABLE IF NOT EXISTS replay_trades (
  run_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  segment TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS replay_trades_run ON replay_trades (run_id, created_at);
CREATE TABLE IF NOT EXISTS push_subs (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
"""

#: Columns added after the first release; created on start when missing.
LEDGER_EXTRA = (("setup", "TEXT"), ("pattern", "TEXT"), ("wave_type", "TEXT"), ("confidence_score", "REAL"))
LEDGER_EXTRA += (
    ("engine_fingerprint", "TEXT"),
    ("paper_reference_fingerprint", "TEXT"),
    ("paper_note", "TEXT"),
    ("mfe_r", "REAL"),
    ("mae_r", "REAL"),
    ("observed_bar_at", "INTEGER"),
    ("observed_close", "REAL"),
    ("review_reason", "TEXT"),
    ("review_net_r", "REAL"),
    ("review_version", "TEXT"),
)
PAPER_EXTRA = (("fee_bps", "REAL NOT NULL DEFAULT 10"), ("slippage_bps", "REAL NOT NULL DEFAULT 2"))
MAX_RUNS_PER_MARKET = 20
MAX_RULES = 200
MAX_SUBS = 20


class LedgerStore:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        self.model_registry_root: Path | None = None
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(self.path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._db.executescript(SCHEMA + DOSSIER_SCHEMA)
            shadow_columns = {r[1] for r in self._db.execute("PRAGMA table_info(learning_shadow_v1)")}
            if "settled_at" not in shadow_columns:
                self._db.execute("ALTER TABLE learning_shadow_v1 ADD COLUMN settled_at INTEGER")
            have = {r[1] for r in self._db.execute("PRAGMA table_info(ledger)").fetchall()}
            for name, kind in LEDGER_EXTRA:
                if name not in have:
                    self._db.execute(
                        f"ALTER TABLE ledger ADD COLUMN {name} {kind}"
                    )  # names are constants above
            self._db.execute(
                """CREATE INDEX IF NOT EXISTS ledger_feedback_cohort ON ledger
                   (engine_fingerprint, venue, symbol, timeframe, setup, side, created_at DESC)
                   WHERE status='resolved' AND source='engine' AND ambiguous=0 AND review_net_r IS NOT NULL"""
            )
            have_paper = {r[1] for r in self._db.execute("PRAGMA table_info(paper_positions)")}
            for name, kind in PAPER_EXTRA:
                if name not in have_paper:
                    self._db.execute(f"ALTER TABLE paper_positions ADD COLUMN {name} {kind}")
            self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    def _all(self, q: str, args: tuple[Any, ...] = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._db.execute(q, args).fetchall()

    def _one(self, q: str, args: tuple[Any, ...] = ()) -> sqlite3.Row | None:
        with self._lock:
            return self._db.execute(q, args).fetchone()

    def _exec(self, q: str, args: tuple[Any, ...] = ()) -> int:
        with self._lock:
            cur = self._db.execute(q, args)
            self._db.commit()
            return cur.rowcount

    # ---- ledger --------------------------------------------------------------------------------

    def add_ledger(self, row: dict[str, Any], dossier: dict[str, Any] | None = None) -> None:
        cols = list(row)
        with self._lock, self._db:
            self._db.execute(
                f"INSERT OR IGNORE INTO ledger ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",  # noqa: S608 (keys are ours)
                tuple(row[c] for c in cols),
            )
            if dossier:
                self._insert_dossier(row["verdict_id"], dossier)

    def _insert_dossier(self, id_: str, dossier: dict[str, Any], review_after: int | None = None) -> None:
        self._db.execute(
            "INSERT OR IGNORE INTO learning_dossiers_v1 VALUES (?, ?, ?, ?, ?, ?)",
            (id_, dossier["stream"], dossier["analysis"]["createdAt"], review_after,
             json_sha256(dossier), record_json.dumps(dossier)),
        )

    def learning_record(self, id_: str) -> dict[str, Any] | None:
        row = self._one(
            """SELECT d.body AS dossier, d.sha256 AS dossier_sha256, o.body AS outcome,
                      o.sha256 AS outcome_sha256, r.body AS review, r.sha256 AS review_sha256, t.body AS thesis
               FROM learning_dossiers_v1 d LEFT JOIN learning_outcomes_v1 o USING (id)
               LEFT JOIN learning_reviews_v1 r USING (id) LEFT JOIN learning_theses_v1 t USING (id)
               WHERE d.id=?""", (id_,),
        )
        if row is None:
            return None
        return {name: record_json.loads(row[name]) if row[name] else None for name in ("dossier", "outcome", "review", "thesis")} | {
            name: row[name] for name in ("dossier_sha256", "outcome_sha256", "review_sha256")
        }

    def save_thesis(self, row: dict[str, Any], thesis: dict[str, Any]) -> None:
        vid = row["verdict_id"]
        stamp = thesis["closed_at"]
        with self._lock, self._db:
            old = self._db.execute("SELECT closed_at, body FROM learning_theses_v1 WHERE id=?", (vid,)).fetchone()
            if old and old["closed_at"] >= stamp:
                return
            self._db.execute(
                "INSERT INTO learning_theses_v1 VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET closed_at=excluded.closed_at, body=excluded.body",
                (vid, stamp, record_json.dumps(thesis)),
            )
            previous = record_json.loads(old["body"]) if old else {
                "regime": thesis["initial_regime"], "higher_regime": thesis["initial_higher_regime"],
                "invalidation": "intact",
            }
            changes = [label for key, label in (("regime", "Chart regime"), ("higher_regime", "Higher-timeframe regime"),
                                                ("invalidation", "Invalidation level"))
                       if thesis[key] is not None and previous[key] is not None and thesis[key] != previous[key]]
            if changes:
                self._db.execute(
                    """INSERT INTO alert_events (at, kind, symbol, venue, timeframe, title, body, price)
                       VALUES (?, 'thesis_change', ?, ?, ?, ?, ?, ?)""",
                    (stamp, row["symbol"], row["venue"], row["timeframe"], "Analysis thesis changed",
                     f"{', '.join(changes)} changed for analysis {vid}.", thesis["price"]),
                )
                self._db.execute("DELETE FROM alert_events WHERE id <= (SELECT MAX(id) FROM alert_events) - 2000")

    def attribution_rows(self, limit: int = 20_000, *, start: int = 0, end: int = 2**63 - 1) -> list[dict[str, Any]]:
        rows = self._all(
            """SELECT d.id, d.stream, d.created_at, json_extract(CAST(d.body AS TEXT),'$.analysis.symbol') AS symbol,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.timeframe') AS timeframe,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.setup') AS setup,
                      json_extract(CAST(d.body AS TEXT),'$.features.regime') AS regime,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.engineFingerprint') AS fingerprint,
                      json_extract(CAST(r.body AS TEXT),'$.available_at') AS available_at,
                      json_extract(CAST(r.body AS TEXT),'$.attribution') AS causes
               FROM learning_reviews_v1 r JOIN learning_dossiers_v1 d USING (id)
               WHERE json_type(CAST(r.body AS TEXT),'$.attribution')='object'
                 AND json_extract(CAST(d.body AS TEXT),'$.coverage')='captured'
                 AND json_extract(CAST(r.body AS TEXT),'$.available_at')>=?
                 AND json_extract(CAST(r.body AS TEXT),'$.available_at')<?
               ORDER BY d.created_at DESC, d.id LIMIT ?""", (start, end, limit),
        )
        return [dict(row) | {"causes": [cause for side in record_json.loads(row["causes"]).values() for cause in side]}
                for row in rows]

    def learning_overview(self, limit: int = 30) -> dict[str, Any]:
        counts = [dict(row) for row in self._all(
            """SELECT stream, count(*) AS dossiers, count(o.id) AS outcomes, count(r.id) AS reviews
               FROM learning_dossiers_v1 d LEFT JOIN learning_outcomes_v1 o USING(id)
               LEFT JOIN learning_reviews_v1 r USING(id) GROUP BY stream ORDER BY stream""",
        )]
        recent = [dict(row) for row in self._all(
            """SELECT d.id, d.stream, d.created_at, d.sha256, o.id IS NOT NULL AS resolved,
                      json_type(CAST(d.body AS TEXT),'$.analysis.plan')='object' AS has_plan,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.symbol') AS symbol,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.timeframe') AS timeframe,
                      json_extract(CAST(d.body AS TEXT),'$.analysis.setup') AS setup,
                      json_extract(CAST(d.body AS TEXT),'$.coverage') AS coverage
               FROM learning_dossiers_v1 d LEFT JOIN learning_outcomes_v1 o USING(id)
               ORDER BY d.created_at DESC,d.id LIMIT ?""", (limit,),
        )]
        return {"counts": counts, "recent": recent}

    def weekly_learning_report(self, end: int) -> dict[str, Any] | None:
        row = self._one("SELECT body, sha256 FROM learning_weekly_v1 WHERE week_ended=?", (end,))
        return {"report": record_json.loads(row["body"]), "sha256": row["sha256"]} if row else None

    def claim_shadow(self, study: dict[str, Any], markets: list[dict[str, Any]], bar: int, now: int) -> dict[str, Any] | None:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            self._db.execute("INSERT OR IGNORE INTO learning_shadow_studies_v1 VALUES (?,?,?,?,NULL)",
                             (study["id"], study["engine"], now, record_json.dumps(study)))
            previous = self._db.execute("SELECT max(bar_at) FROM learning_shadow_v1 WHERE study=?", (study["id"],)).fetchone()[0]
            cadence = Timeframe.H4.ms
            if previous is not None and previous + cadence < bar:
                for missed in range(max(previous + cadence, bar - cadence * 42), bar, cadence):
                    for market in markets:
                        key = (study["id"], market["venue"], market["symbol"], missed)
                        self._db.execute(
                            """INSERT OR IGNORE INTO learning_shadow_v1 (id,study,venue,symbol,bar_at,retry_after,detail)
                               VALUES (?,?,?,?,?,?,'missed_window')""", (json_sha256(key), *key, now),
                        )
            for market in markets:
                key = (study["id"], market["venue"], market["symbol"], bar)
                self._db.execute(
                    "INSERT OR IGNORE INTO learning_shadow_v1 (id,study,venue,symbol,bar_at,retry_after) VALUES (?,?,?,?,?,?)",
                    (json_sha256(key), *key, now),
                )
            row = self._db.execute(
                """SELECT id, venue, symbol, bar_at FROM learning_shadow_v1 WHERE study=? AND bar_at=?
                   AND decision IS NULL AND retry_after<=?
                   AND NOT EXISTS (SELECT 1 FROM learning_shadow_v1 WHERE study=? AND bar_at=?
                                   AND lease IS NOT NULL AND retry_after>?)
                   ORDER BY retry_after,id LIMIT 1""", (study["id"], bar, now, study["id"], bar, now),
            ).fetchone()
            if row is None:
                return None
            lease = uuid.uuid4().hex
            self._db.execute("UPDATE learning_shadow_v1 SET lease=?, retry_after=? WHERE id=?",
                             (lease, now + 180_000, row["id"]))
            return dict(row) | {"lease": lease}

    def shadow_claim(self, id_: str, lease: str, now: int) -> dict[str, Any] | None:
        row = self._one(
            """SELECT o.*,s.engine,s.manifest,s.promotion FROM learning_shadow_v1 o JOIN learning_shadow_studies_v1 s ON o.study=s.id
               WHERE o.id=? AND o.lease=? AND o.retry_after>=? AND o.decision IS NULL""", (id_, lease, now),
        )
        return dict(row) if row else None

    def finish_shadow(self, row: dict[str, Any], now: int, start: int, eligible: bool, decision: dict[str, Any],
                      dossier: dict[str, Any] | None = None) -> bool:
        with self._lock, self._db:
            changed = self._db.execute(
                """UPDATE learning_shadow_v1 SET decision=?, seen_at=?, starts_at=?, eligible=?, lease=NULL, retry_after=?, detail=NULL
                   WHERE id=? AND lease=? AND decision IS NULL AND retry_after>=?""",
                (record_json.dumps(decision), now, start, eligible, start, row["id"], row["lease"], now),
            ).rowcount
            if changed and dossier:
                self._insert_dossier(row["id"], dossier)
            return bool(changed)

    def fail_shadow(self, row: dict[str, Any], now: int, timely: bool = False) -> None:
        self._exec("UPDATE learning_shadow_v1 SET detail='feed_unavailable', lease=NULL, retry_after=? WHERE id=? AND lease=?",
                   (now + (20_000 if timely else 120_000), row["id"], row["lease"]))

    def due_shadow(self, now: int) -> list[dict[str, Any]]:
        rows = self._all("""SELECT o.*,json_extract(CAST(s.manifest AS TEXT),'$.protocol_sha256') AS protocol_sha256
                            FROM learning_shadow_v1 o JOIN learning_shadow_studies_v1 s ON o.study=s.id
                            WHERE o.result IS NULL AND o.decision IS NOT NULL
                            AND o.retry_after<=? ORDER BY o.retry_after,o.id LIMIT 128""", (now,))
        return [self._read_shadow(row) for row in rows]

    def shadow_health(self) -> dict[str, Any]:
        row = self._one("""SELECT max(seen_at) AS last_capture, count(CASE WHEN decision IS NOT NULL AND result IS NULL THEN 1 END) AS pending,
                         min(CASE WHEN decision IS NOT NULL AND result IS NULL THEN starts_at END) AS oldest_pending,
                         count(CASE WHEN detail IS NOT NULL THEN 1 END) AS data_issues FROM learning_shadow_v1
                         WHERE study=(SELECT id FROM learning_shadow_studies_v1 ORDER BY registered_at DESC,id LIMIT 1)""")
        ledger_bytes = 0 if self.path == ":memory:" else Path(self.path).stat().st_size
        return dict(row) | {"ledger_bytes": ledger_bytes, "capture_paused": ledger_bytes >= 2 * 1024**3}

    @staticmethod
    def _read_shadow(row: sqlite3.Row) -> dict[str, Any]:
        return dict(row) | {key: record_json.loads(row[key]) if row[key] else None for key in ("decision", "result")}

    def resolve_shadow(self, id_: str, retry: int, result: dict[str, Any] | None, detail: str | None = None,
                       *, outcome: dict[str, Any] | None = None, settled_at: int | None = None) -> None:
        with self._lock, self._db:
            changed = self._db.execute(
                "UPDATE learning_shadow_v1 SET result=?, retry_after=?, detail=?, settled_at=? WHERE id=? AND result IS NULL",
                (record_json.dumps(result) if result else None, retry, detail, settled_at, id_),
            ).rowcount
            if changed and outcome and self._db.execute("SELECT 1 FROM learning_dossiers_v1 WHERE id=?", (id_,)).fetchone():
                self._db.execute("INSERT OR IGNORE INTO learning_outcomes_v1 VALUES (?,?,?)",
                                 (id_, json_sha256(outcome), record_json.dumps(outcome)))

    def register_shadow_study(self, study: dict[str, Any], now: int) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self._db.execute("SELECT 1 FROM learning_shadow_studies_v1 WHERE promotion IS NOT NULL LIMIT 1").fetchone():
                raise ValueError("A paper promotion is under observation. Its rollback monitor must remain active.")
            return bool(self._db.execute("INSERT OR IGNORE INTO learning_shadow_studies_v1 VALUES (?,?,?,?,NULL)",
                                         (study["id"], study["engine"], now, record_json.dumps(study))).rowcount)

    def shadow_study(self, engine: str | None = None) -> dict[str, Any] | None:
        row = (self._one("SELECT * FROM learning_shadow_studies_v1 WHERE engine=? ORDER BY registered_at DESC,id LIMIT 1", (engine,))
               if engine else self._one("SELECT * FROM learning_shadow_studies_v1 ORDER BY registered_at DESC,id LIMIT 1"))
        return dict(row) | {key: record_json.loads(row[key]) if row[key] else None for key in ("manifest", "promotion")} if row else None

    def shadow_rows(self, study: str) -> list[dict[str, Any]]:
        rows = self._all("SELECT * FROM learning_shadow_v1 WHERE study=? ORDER BY bar_at DESC,id LIMIT 12_000", (study,))
        return [self._read_shadow(row) for row in rows]

    def shadow_cycle(self, study: str, bar_at: int) -> list[dict[str, Any]]:
        return [self._read_shadow(row) for row in self._all(
            "SELECT * FROM learning_shadow_v1 WHERE study=? AND bar_at=? ORDER BY symbol", (study, bar_at),
        )]

    def follow_shadow_cycle(self, study: str, close_at: int, now: int) -> None:
        self._exec("INSERT OR IGNORE INTO learning_cycle_watch_v1 VALUES (?,?,?,NULL,'waiting_for_close')",
                   (study, close_at, now))

    def followed_shadow_cycles(self, active_only: bool = False) -> list[dict[str, Any]]:
        query = (
            "SELECT * FROM learning_cycle_watch_v1 WHERE completed_at IS NULL ORDER BY close_at LIMIT 16"
            if active_only else "SELECT * FROM learning_cycle_watch_v1 ORDER BY close_at DESC LIMIT 16"
        )
        return [dict(row) for row in self._all(query)]

    def update_followed_cycle(
        self, watch: dict[str, Any], now: int, event: dict[str, Any], complete: bool,
    ) -> None:
        with self._lock, self._db:
            changed = self._db.execute(
                """UPDATE learning_cycle_watch_v1 SET status=?,completed_at=?
                   WHERE study=? AND close_at=? AND status=? AND completed_at IS NULL""",
                (event["status"], now if complete else None, watch["study"], watch["close_at"], watch["status"]),
            ).rowcount
            if changed:
                study = watch["study"]
                self._db.execute("INSERT OR IGNORE INTO learning_shadow_events_v1 VALUES (?,?,?,?,?)", (
                    json_sha256([study, "capture_cycle", event]), study, now, "capture_cycle", record_json.dumps(event),
                ))

    def shadow_registry_count(self) -> int:
        from .perp_models import trial_count

        local = self._one("SELECT (SELECT count(*) FROM learning_trials_v1) + 2 * (SELECT count(*) FROM learning_shadow_studies_v1)")[0]
        root = self.model_registry_root
        if not root:
            return local
        # Independent research databases each own a disjoint set of trial IDs.
        # Include failed and unscorable trials in the promotion penalty.
        total = local + trial_count(root)
        for name in ("safe-volatility/stop-trials.sqlite", "safe-volatility/price-audit/trials.sqlite",
                     "safe-volatility/interval-recovery/trials.sqlite", "phase25/trials.sqlite"):
            path = root / name
            if path.is_file():
                db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
                try:
                    total += db.execute("SELECT count(*) FROM learning_trials_v1").fetchone()[0]
                finally:
                    db.close()
        return total

    def shadow_events(self, study: str) -> list[dict[str, Any]]:
        rows = self._all("SELECT * FROM learning_shadow_events_v1 WHERE study=? ORDER BY at DESC,id LIMIT 60", (study,))
        return [dict(row) | {"body": record_json.loads(row["body"])} for row in rows]

    def put_shadow_event(self, study: str, at: int, kind: str, body: dict[str, Any]) -> None:
        self._exec("INSERT OR IGNORE INTO learning_shadow_events_v1 VALUES (?,?,?,?,?)",
                   (json_sha256([study, kind, body]), study, at, kind, record_json.dumps(body)))

    def promote_shadow(self, study: str, at: int, quarter_start: int, approval_sha: str, record: dict[str, Any]) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self._db.execute(
                "SELECT 1 FROM learning_shadow_events_v1 WHERE id=? OR (kind='promotion' AND at>=?) LIMIT 1",
                (approval_sha, quarter_start),
            ).fetchone():
                return False
            self._db.execute("UPDATE learning_shadow_studies_v1 SET promotion=? WHERE id=?",
                             (record_json.dumps(record), study))
            self._db.execute("INSERT INTO learning_shadow_events_v1 VALUES (?,?,?,?,?)",
                             (approval_sha, study, at, "promotion", record_json.dumps(record)))
            return True

    def rollback_shadow(self, study: str, at: int, promotion: dict[str, Any], report: dict[str, Any]) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            changed = self._db.execute("UPDATE learning_shadow_studies_v1 SET promotion=NULL WHERE id=? AND promotion=?",
                                       (study, record_json.dumps(promotion))).rowcount
            if changed:
                body = report | {"from": promotion["candidate"], "to": promotion["previous"],
                                 "approval_sha256": promotion["approval_sha256"]}
                self._db.execute("INSERT INTO learning_shadow_events_v1 VALUES (?,?,?,?,?)",
                                 (json_sha256([study, "rollback", body]), study, at, "rollback", record_json.dumps(body)))
            return bool(changed)

    def save_weekly_learning_report(self, end: int, report: dict[str, Any]) -> None:
        self._exec("INSERT OR IGNORE INTO learning_weekly_v1 VALUES (?,?,?)", (end, record_json.dumps(report), json_sha256(report)))

    def claim_provider_review(self, end: int, now: int) -> bool:
        with self._lock, self._db:
            claimed = self._db.execute("INSERT OR IGNORE INTO learning_provider_review_v1 VALUES (?,?,NULL)",
                                       (end, now)).rowcount
            if not claimed:
                self._db.execute(
                    """UPDATE learning_provider_review_v1 SET body=? WHERE week_ended=? AND body IS NULL AND started_at<?""",
                    (record_json.dumps({"mode": "deterministic", "reason": "interrupted_review"}), end, now - 30 * 60_000),
                )
            return bool(claimed)

    def finish_provider_review(self, end: int, review: dict[str, Any]) -> None:
        self._exec("UPDATE learning_provider_review_v1 SET body=? WHERE week_ended=? AND body IS NULL",
                   (record_json.dumps(review), end))

    def provider_review(self, end: int) -> dict[str, Any] | None:
        row = self._one("SELECT body FROM learning_provider_review_v1 WHERE week_ended=?", (end,))
        return record_json.loads(row["body"]) if row and row["body"] else None

    def review_extremes(self, start: int, end: int) -> list[dict[str, Any]]:
        chosen = []
        for direction in ("DESC", "ASC"):
            picks = self._all(
                f"""SELECT d.id, d.body, o.body AS observed FROM learning_dossiers_v1 d
                    JOIN learning_outcomes_v1 o USING (id) WHERE d.stream IN ('live','paper')
                    AND json_extract(CAST(d.body AS TEXT),'$.coverage')='captured'
                    AND json_extract(CAST(o.body AS TEXT),'$.label_available_at')>=?
                    AND json_extract(CAST(o.body AS TEXT),'$.label_available_at')<?
                    AND json_extract(CAST(o.body AS TEXT),'$.data_quality')='closed_ohlcv'
                    ORDER BY json_extract(CAST(o.body AS TEXT),'$.net_r') {direction}, d.id {direction} LIMIT 5""",  # noqa: S608
                (start, end),
            )
            chosen.extend({"id": r["id"], "dossier": record_json.loads(r["body"]), "outcome": record_json.loads(r["observed"])}
                          for r in picks)
        return list({row["id"]: row for row in chosen}.values())

    def register_hypothesis(self, id_: str, end: int, now: int, record: dict[str, Any]) -> bool:
        return bool(self._exec("INSERT OR IGNORE INTO learning_hypotheses_v1 VALUES (?,?,?,?)",
                               (id_, end, now, record_json.dumps(record))))

    def hypotheses(self) -> list[dict[str, Any]]:
        rows = self._all("SELECT * FROM learning_hypotheses_v1 ORDER BY registered_at DESC,id LIMIT 50")
        return [dict(row) | {"body": record_json.loads(row["body"])} for row in rows]

    def pending_reviews(self, now: int, limit: int = 128) -> list[dict[str, Any]]:
        return [dict(row) for row in self._all(
            """SELECT l.* FROM learning_dossiers_v1 d JOIN ledger l ON d.id=l.verdict_id
               WHERE d.review_after <= ? ORDER BY d.review_after, d.id LIMIT ?""", (now, limit),
        )]

    def register_learning_trial(self, trial_id: str, manifest: dict[str, Any]) -> None:
        self._exec("INSERT OR IGNORE INTO learning_trials_v1 VALUES (?,?,?,'registered',NULL)",
                   (trial_id, int(time.time() * 1000), record_json.dumps(manifest)))

    def learning_trial_status(self, trial_id: str) -> str | None:
        row = self._one("SELECT status FROM learning_trials_v1 WHERE id=?", (trial_id,))
        return row["status"] if row else None

    def learning_trial(self, trial_id: str) -> tuple[dict[str, Any], dict[str, Any] | None] | None:
        row = self._one("SELECT request, result FROM learning_trials_v1 WHERE id=?", (trial_id,))
        return (record_json.loads(row[0]), record_json.loads(row[1]) if row[1] else None) if row else None

    def finish_learning_trial(self, trial_id: str, result: dict[str, Any], status: str = "complete") -> None:
        self._exec("UPDATE learning_trials_v1 SET status=?, result=? WHERE id=? AND status='registered'",
                   (status, record_json.dumps(result), trial_id))

    def learning_trials(self, limit: int = 30) -> dict[str, Any]:
        rows = self._all("SELECT * FROM learning_trials_v1 ORDER BY created_at DESC, id LIMIT ?", (limit,))
        n = self._one("SELECT count(*) FROM learning_trials_v1")[0]
        return {"n": n, "trials": [{"id": row["id"], "status": row["status"], "created_at": row["created_at"],
                "manifest": record_json.loads(row["request"]), "result": record_json.loads(row["result"]) if row["result"] else None}
                for row in rows]}

    def calibration_watch(self, study: str) -> list[dict[str, Any]]:
        return [dict(row) | {"body": record_json.loads(row["body"])} for row in self._all(
            "SELECT * FROM learning_calibration_watch_v1 WHERE study=? ORDER BY symbol", (study,),
        )]

    def save_calibration_watch(self, id_: str, study: str, symbol: str, next_check: int, body: dict[str, Any]) -> None:
        self._exec(
            """INSERT INTO learning_calibration_watch_v1 VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE
               SET next_check_at=excluded.next_check_at,body=excluded.body""",
            (id_, study, symbol, next_check, record_json.dumps(body)),
        )

    def calibration_rows(self, spec: dict[str, Any], start: int, end: int, limit: int) -> Iterator[dict[str, Any]]:
        previous = (start, "")
        for offset in range(0, limit, 128):
            rows = self._all(
                """SELECT d.id, d.created_at, d.stream, d.sha256, o.sha256 AS outcome_sha256,
                          json_extract(CAST(d.body AS TEXT),'$.analysis.plan') AS plan,
                          json_extract(CAST(d.body AS TEXT),'$.analysis.confidenceScore') AS confidence,
                          json_extract(CAST(d.body AS TEXT),'$.inputs') AS inputs,
                          json_extract(CAST(d.body AS TEXT),'$.features') AS features,
                          json_extract(CAST(d.body AS TEXT),'$.cost_at_target_r') AS cost_r,
                          json_extract(CAST(d.body AS TEXT),'$.cost_model') AS cost_model,
                          json_extract(CAST(d.body AS TEXT),'$.provenance') AS provenance,
                          json_extract(CAST(d.body AS TEXT),'$.coverage') AS coverage, o.body AS outcome
                   FROM learning_dossiers_v1 d JOIN learning_outcomes_v1 o USING (id)
                   WHERE d.stream=? AND (d.created_at,d.id)>(?,?) AND d.created_at<?
                     AND json_extract(CAST(d.body AS TEXT),'$.analysis.venue')=?
                     AND json_extract(CAST(d.body AS TEXT),'$.analysis.symbol')=?
                     AND json_extract(CAST(d.body AS TEXT),'$.analysis.timeframe')=?
                     AND json_extract(CAST(d.body AS TEXT),'$.analysis.engineFingerprint')=?
                     AND (? IS NULL OR json_extract(CAST(d.body AS TEXT),'$.provenance.shadow_study')=?)
                   ORDER BY d.created_at,d.id LIMIT ?""",
                (spec["stream"], *previous, end, spec["venue"], spec["symbol"], spec["timeframe"],
                 spec["engine_fingerprint"], spec.get("shadow_study"), spec.get("shadow_study"), min(128, limit - offset)),
            )
            if not rows:
                return
            for row in rows:
                outcome = record_json.loads(row["outcome"])
                if outcome["label_available_at"] > end:
                    continue
                yield {"id": row["id"], "created_at": row["created_at"], "dossier_sha256": row["sha256"],
                       "outcome_sha256": row["outcome_sha256"], "dossier": {
                           "stream": row["stream"], "coverage": row["coverage"],
                           "analysis": {"plan": record_json.loads(row["plan"]), "confidenceScore": row["confidence"]},
                           "features": record_json.loads(row["features"]), "inputs": record_json.loads(row["inputs"]),
                           "cost_model": record_json.loads(row["cost_model"]), "cost_at_target_r": row["cost_r"],
                           "provenance": record_json.loads(row["provenance"]) if row["provenance"] else {},
                       }, "outcome": outcome}
            previous = (rows[-1]["created_at"], rows[-1]["id"])

    def finish_review(self, id_: str, review: dict[str, Any] | None, retry_after: int | None) -> None:
        with self._lock, self._db:
            self._db.execute("UPDATE learning_dossiers_v1 SET review_after=? WHERE id=? AND review_after IS NOT NULL",
                             (retry_after, id_))
            if review is not None:
                self._db.execute("INSERT OR IGNORE INTO learning_reviews_v1 VALUES (?, ?, ?)",
                                 (id_, json_sha256(review), record_json.dumps(review)))

    def ledger_rows(self, status: str | None = None, limit: int = 500, *, fingerprint: str | None = None) -> list[dict[str, Any]]:
        q = "SELECT * FROM ledger"
        args: list[Any] = []
        if status:
            q += " WHERE status = ?"
            args.append(status)
        if fingerprint is not None:
            q += (" AND" if status else " WHERE") + " engine_fingerprint = ?"
            args.append(fingerprint)
        q += " ORDER BY created_at DESC LIMIT ?"
        args.append(limit)
        return [dict(r) | {"ambiguous": bool(r["ambiguous"])} for r in self._all(q, tuple(args))]

    def collection_annotations(self) -> dict[str, dict[str, Any]]:
        return {
            row["verdict_id"]: {"tags": record_json.loads(row["tags"]), "notes": row["notes"]}
            for row in self._all("SELECT verdict_id,tags,notes FROM collection_annotations")
        }

    def annotate_verdict(self, vid: str, tags: list[str], notes: str) -> bool:
        return bool(
            self._exec(
                """INSERT INTO collection_annotations (verdict_id,tags,notes)
               SELECT verdict_id,?,? FROM ledger WHERE verdict_id=?
               ON CONFLICT (verdict_id) DO UPDATE SET tags=excluded.tags,notes=excluded.notes""",
                (record_json.dumps(tags).decode(), notes, vid),
            )
        )

    def pending_resolutions(self, limit: int = 2000) -> list[dict[str, Any]]:
        return [
            dict(row)
            for row in self._all(
                "SELECT * FROM ledger WHERE status = 'open' ORDER BY checked_at, created_at, verdict_id LIMIT ?",
                (limit,),
            )
        ]

    def ledger_row(self, vid: str) -> dict[str, Any] | None:
        r = self._one("SELECT * FROM ledger WHERE verdict_id = ?", (vid,))
        return dict(r) | {"ambiguous": bool(r["ambiguous"])} if r else None

    def feedback_cohort(self, row: dict[str, Any], version: str) -> list[dict[str, Any]]:
        keys = ("venue", "symbol", "timeframe", "setup", "side", "engineFingerprint")
        return [dict(item) for item in self._all(
            """SELECT created_at, resolved_at, exit_ts, review_net_r FROM ledger
               WHERE venue=? AND symbol=? AND timeframe=? AND setup=? AND side=? AND engine_fingerprint=?
               AND source='engine' AND status='resolved' AND ambiguous=0 AND review_version=?
               AND review_net_r IS NOT NULL AND resolved_at <= ? AND created_at < ?
               ORDER BY created_at DESC, verdict_id LIMIT 20000""",
            (*(row[key] for key in keys), version, row["createdAt"], row["createdAt"]),
        )]

    def update_ledger(
        self, vid: str, *, learning_outcome: dict[str, Any] | None = None, review_after: int | None = None, **ch: Any,
    ) -> bool:
        allowed = {
            "status",
            "outcome",
            "exit_price",
            "exit_ts",
            "r",
            "ambiguous",
            "bars_seen",
            "checked_at",
            "resolved_at",
            "paper_note",
            "mfe_r",
            "mae_r",
            "observed_bar_at",
            "observed_close",
            "review_reason",
            "review_net_r",
            "review_version",
        }
        if not set(ch) <= allowed:
            raise KeyError(set(ch) - allowed)
        sets = ", ".join(f"{k} = ?" for k in ch)
        with self._lock, self._db:
            changed = self._db.execute(
                f"UPDATE ledger SET {sets} WHERE verdict_id = ? AND status = 'open'",  # noqa: S608
                (*ch.values(), vid),
            ).rowcount
            if changed and ch.get("status") == "resolved":
                if learning_outcome and self._db.execute(
                    "UPDATE learning_dossiers_v1 SET review_after=? WHERE id=?", (review_after, vid),
                ).rowcount:
                    self._db.execute("INSERT OR IGNORE INTO learning_outcomes_v1 VALUES (?, ?, ?)",
                                     (vid, json_sha256(learning_outcome), record_json.dumps(learning_outcome)))
                paper = self._db.execute(
                    """SELECT l.entry, l.stop, p.fee_bps, p.slippage_bps
                       FROM paper_positions p JOIN ledger l USING (verdict_id) WHERE p.verdict_id = ?""",
                    (vid,),
                ).fetchone()
                if paper:
                    net_r = ch["r"] - cost_r(
                        paper["entry"],
                        ch["exit_price"],
                        paper["stop"],
                        paper["fee_bps"],
                        paper["slippage_bps"],
                    )
                    self._db.execute(
                        "UPDATE paper_positions SET net_r = ? WHERE verdict_id = ?", (net_r, vid)
                    )
                    self._db.execute("UPDATE paper_revision SET revision = revision + 1")
            return bool(changed)

    def paper_version(self) -> int:
        row = self._one("SELECT revision FROM paper_revision WHERE singleton = 1")
        assert row is not None
        return int(row[0])

    def add_paper_position(
        self,
        vid: str,
        replay_id: str,
        gross_risk: float,
        stop_risk: float,
        fee: float,
        slip: float,
        version: int,
    ) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self._db.execute("SELECT revision FROM paper_revision").fetchone()[0] != version:
                return False
            inserted = self._db.execute(
                """INSERT OR IGNORE INTO paper_positions
                   (verdict_id, replay_id, gross_risk, stop_risk, fee_bps, slippage_bps)
                   SELECT verdict_id, ?, ?, ?, ?, ? FROM ledger WHERE verdict_id = ? AND status = 'open'
                     AND (? = '' OR EXISTS (SELECT 1 FROM replay_runs WHERE id = ?))""",
                (replay_id, gross_risk, stop_risk, fee, slip, vid, replay_id, replay_id),
            ).rowcount
            if inserted:
                self._db.execute("UPDATE paper_revision SET revision = revision + 1")
            return bool(inserted)

    def paper_positions(
        self, *, since: int | None = None, replay_id: str | None = None, fingerprint: str | None = None
    ) -> list[dict[str, Any]]:
        query = """
            SELECT l.*, p.replay_id, p.gross_risk, p.stop_risk, p.net_r, p.fee_bps, p.slippage_bps
            FROM paper_positions p JOIN ledger l USING (verdict_id)
        """
        if replay_id is not None:
            return [dict(r) for r in self._all(query + " WHERE p.replay_id = ?", (replay_id,))]
        if fingerprint is not None:
            return [dict(r) for r in self._all(query + " WHERE l.engine_fingerprint = ?", (fingerprint,))]
        if since is not None:
            return [
                dict(r) for r in self._all(query + " WHERE l.status = 'open' OR l.exit_ts >= ?", (since,))
            ]
        return [dict(r) for r in self._all(query)]

    def paper_position(self, vid: str) -> dict[str, Any] | None:
        row = self._one("SELECT * FROM paper_positions WHERE verdict_id = ?", (vid,))
        return dict(row) if row else None

    def evidence_paper_positions(self, venue: str, symbol: str, timeframe: str) -> list[dict[str, Any]]:
        return [
            dict(row)
            for row in self._all(
                """SELECT l.*, p.net_r, p.replay_id, p.gross_risk FROM paper_positions p JOIN ledger l USING (verdict_id)
                   WHERE l.venue = ? AND l.symbol = ? AND l.timeframe = ?""",
                (venue, symbol, timeframe),
            )
        ]

    def paper_watch(self, market: tuple[str, str, str]) -> dict[str, Any] | None:
        row = self._one(
            """SELECT w.*, (SELECT count(*) FROM paper_catchup c
                WHERE (c.venue,c.symbol,c.timeframe)=(w.venue,w.symbol,w.timeframe)) AS catch_up_rows
                FROM paper_watch w WHERE venue=? AND symbol=? AND timeframe=?""",
            market,
        )
        return dict(row) if row else None

    def set_paper_watch(self, market: tuple[str, str, str], enabled: bool, now: int) -> None:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            current = self._db.execute(
                "SELECT enabled FROM paper_watch WHERE venue=? AND symbol=? AND timeframe=?", market
            ).fetchone()
            if (current and bool(current["enabled"]) == enabled) or (not current and not enabled):
                return
            if (
                enabled
                and self._db.execute("SELECT count(*) FROM paper_watch WHERE enabled=1").fetchone()[0] >= 20
            ):
                raise ValueError("At most 20 markets can be tracked.")
            self._db.execute(
                """INSERT INTO paper_watch (venue,symbol,timeframe,enabled,started_at,last_bar,checked_at)
                   VALUES (?,?,?,?,?,?,0)
                   ON CONFLICT (venue,symbol,timeframe) DO UPDATE SET enabled=excluded.enabled,
                   last_bar=excluded.last_bar, lease_id=NULL, lease_until=NULL, lease_bar=NULL, last_error=NULL""",
                (*market, enabled, now, last_closed_open(Timeframe(market[2]), now)),
            )

    def claim_paper_watch(self, now: int) -> dict[str, Any] | None:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            watches = self._db.execute(
                """SELECT * FROM paper_watch WHERE enabled=1 AND checked_at<=?
                   AND (lease_until IS NULL OR lease_until<=?) ORDER BY checked_at,venue,symbol,timeframe""",
                (now - 30_000, now),
            )
            for row in watches:
                if not active_market(row["venue"], row["symbol"]) or ":" in row["symbol"]:
                    self._db.execute(
                        """UPDATE paper_watch SET enabled=0,lease_id=NULL,lease_until=NULL,lease_bar=NULL
                           WHERE venue=? AND symbol=? AND timeframe=?""",
                        (row["venue"], row["symbol"], row["timeframe"]),
                    )
                    continue
                tf = Timeframe(row["timeframe"])
                bar = last_closed_open(tf, now, settle_ms=10_000)
                if bar <= row["last_bar"]:
                    continue
                lease = uuid.uuid4().hex
                self._db.execute(
                    """UPDATE paper_watch SET checked_at=?,lease_id=?,lease_until=?,lease_bar=?
                       WHERE venue=? AND symbol=? AND timeframe=?""",
                    (now, lease, now + 180_000, bar, row["venue"], row["symbol"], row["timeframe"]),
                )
                return {k: row[k] for k in ("venue", "symbol", "timeframe")} | {
                    "bar": bar,
                    "lease_id": lease,
                }
        return None

    def finish_paper_watch(
        self,
        lease: str,
        bar: int,
        verdict_id: str | None,
        error: str | None,
        cache: CandleStore | None = None,
    ) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            row = self._db.execute(
                "SELECT * FROM paper_watch WHERE lease_id=? AND enabled=1", (lease,)
            ).fetchone()
            if row is None or bar != row["lease_bar"] or bar <= row["last_bar"]:
                return False
            market = row["venue"], row["symbol"], row["timeframe"]
            if error is not None:
                self._db.execute(
                    "UPDATE paper_watch SET last_error=?,lease_id=NULL,lease_until=NULL,lease_bar=NULL WHERE lease_id=?",
                    (error, lease),
                )
                return True
            saved = self._db.execute(
                "SELECT 1 FROM ledger WHERE verdict_id=? AND venue=? AND symbol=? AND timeframe=?",
                (verdict_id, *market),
            ).fetchone()
            if not saved:
                return False
            step = Timeframe(row["timeframe"]).ms
            start = max(row["last_bar"] + step, HOLDOUT_END_MS)
            missed = max(0, (bar - start) // step)
            if missed and cache is not None:
                # Catch-up records are stored observations of closed bars, with no historical verdict or position.
                available = cache.read(*market, max(start, bar - 200 * step), bar - 1)
                recorded = int(time.time() * 1000)
                self._db.executemany(
                    "INSERT OR IGNORE INTO paper_catchup VALUES (?,?,?,?,?,'catch_up')",
                    ((*market, int(t), recorded) for t in available.ts if (bar - t) % step == 0),
                )
            self._db.execute(
                """UPDATE paper_watch SET last_bar=?,last_kind=?,missed_bars=missed_bars+?,last_verdict_id=?,
                   last_error=NULL,lease_id=NULL,lease_until=NULL,lease_bar=NULL WHERE lease_id=?""",
                (bar, "catch_up" if missed else "live", missed, verdict_id, lease),
            )
            return True

    def paper_replays(self) -> list[dict[str, Any]]:
        rows = self._all(
            """SELECT r.* FROM replay_runs r WHERE EXISTS
               (SELECT 1 FROM paper_positions p WHERE p.replay_id = r.id)
               ORDER BY r.created_at DESC, r.id"""
        )
        return [self._run(r) for r in rows]

    def paper_baselines(self, row: dict[str, Any], fee: float, slip: float) -> list[dict[str, Any]]:
        rows = self._all(
            """SELECT r.* FROM replay_runs r
               WHERE r.venue = ? AND r.symbol = ? AND r.timeframe = ? AND r.fingerprint = ?
                 AND r.fee_bps = ? AND r.slippage_bps = ? AND r.created_at < ? AND r.last_ts < ?
               ORDER BY EXISTS (SELECT 1 FROM paper_positions p WHERE p.replay_id = r.id) DESC,
                        r.created_at DESC, r.id""",
            (
                row["venue"],
                row["symbol"],
                row["timeframe"],
                row["paper_reference_fingerprint"] or row["engine_fingerprint"],
                fee,
                slip,
                row["created_at"],
                row["created_at"],
            ),
        )
        return [self._run(r) for r in rows]

    # ---- alert rules ---------------------------------------------------------------------------

    @staticmethod
    def _rule(r: sqlite3.Row) -> dict[str, Any]:
        d = dict(r)
        d["params"] = record_json.loads(d["params"])
        d["state"] = record_json.loads(d["state"])
        d["enabled"] = bool(d["enabled"])
        return d

    def add_rule(self, rule: dict[str, Any]) -> dict[str, Any]:
        n = self._one("SELECT COUNT(*) FROM alert_rules")
        if n and n[0] >= MAX_RULES:
            raise ValueError(f"at most {MAX_RULES} alert rules")
        rid = uuid.uuid4().hex[:16]
        self._exec(
            "INSERT INTO alert_rules (id,label,kind,venue,symbol,timeframe,params,state,repeat,enabled,created_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                rid,
                rule["label"],
                rule["kind"],
                rule["venue"],
                rule["symbol"],
                rule["timeframe"],
                record_json.dumps(rule["params"]).decode(),
                "{}",
                rule["repeat"],
                int(rule.get("enabled", True)),
                int(time.time() * 1000),
            ),
        )
        return self.get_rule(rid) or {}

    def get_rule(self, rid: str) -> dict[str, Any] | None:
        r = self._one("SELECT * FROM alert_rules WHERE id = ?", (rid,))
        return self._rule(r) if r else None

    def rules(self, enabled_only: bool = False) -> list[dict[str, Any]]:
        q = (
            "SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY created_at"
            if enabled_only
            else "SELECT * FROM alert_rules ORDER BY created_at"
        )
        return [self._rule(r) for r in self._all(q)]

    def update_rule(self, rid: str, **ch: Any) -> bool:
        allowed = {"label", "params", "state", "repeat", "enabled", "last_fired_at", "fired_count"}
        if not set(ch) <= allowed:
            raise KeyError(set(ch) - allowed)
        vals = []
        for k, v in ch.items():
            vals.append(
                record_json.dumps(v).decode() if k in ("params", "state") else (int(v) if k == "enabled" else v)
            )
        sets = ", ".join(f"{k} = ?" for k in ch)
        return self._exec(f"UPDATE alert_rules SET {sets} WHERE id = ?", (*vals, rid)) > 0  # noqa: S608

    def delete_rule(self, rid: str) -> bool:
        return self._exec("DELETE FROM alert_rules WHERE id = ?", (rid,)) > 0

    # ---- alert events --------------------------------------------------------------------------

    def add_event(self, e: dict[str, Any]) -> int:
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO alert_events (rule_id,at,kind,symbol,venue,timeframe,title,body,price) VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    e.get("rule_id"),
                    e["at"],
                    e["kind"],
                    e["symbol"],
                    e["venue"],
                    e["timeframe"],
                    e["title"],
                    e["body"],
                    e.get("price"),
                ),
            )
            self._db.execute("DELETE FROM alert_events WHERE id <= (SELECT MAX(id) FROM alert_events) - 2000")
            self._db.commit()
            return int(cur.lastrowid or 0)

    def set_delivered(self, eid: int, delivered: dict[str, Any]) -> None:
        self._exec(
            "UPDATE alert_events SET delivered = ? WHERE id = ?", (record_json.dumps(delivered).decode(), eid)
        )

    def events(self, after_id: int = 0, limit: int = 100) -> list[dict[str, Any]]:
        rows = self._all(
            "SELECT * FROM alert_events WHERE id > ? ORDER BY id DESC LIMIT ?", (after_id, limit)
        )
        return [dict(r) | {"delivered": record_json.loads(r["delivered"])} for r in rows]

    # ---- push subscriptions --------------------------------------------------------------------

    def add_sub(self, endpoint: str, p256dh: str, auth: str) -> str:
        n = self._one("SELECT COUNT(*) FROM push_subs")
        if n and n[0] >= MAX_SUBS:
            raise ValueError(f"at most {MAX_SUBS} push subscriptions")
        sid = uuid.uuid4().hex[:16]
        self._exec(
            "INSERT OR REPLACE INTO push_subs (id,endpoint,p256dh,auth,created_at) VALUES (?,?,?,?,?)",
            (sid, endpoint, p256dh, auth, int(time.time() * 1000)),
        )
        return sid

    def subs(self) -> list[dict[str, Any]]:
        return [dict(r) for r in self._all("SELECT * FROM push_subs")]

    def delete_sub(self, endpoint: str) -> bool:
        return self._exec("DELETE FROM push_subs WHERE endpoint = ?", (endpoint,)) > 0

    def _insert_provenance(
        self, run_id: str, kind: str, request: dict[str, Any], provenance: dict[str, Any]
    ) -> None:
        self._db.execute(
            "INSERT INTO run_provenance (run_id,kind,created_at,request,provenance) VALUES (?,?,?,?,?)",
            (
                run_id,
                kind,
                int(time.time() * 1000),
                record_json.dumps(request).decode(),
                record_json.dumps(provenance).decode(),
            ),
        )

    def add_backtest_provenance(self, request: dict[str, Any], provenance: dict[str, Any]) -> str:
        rid = uuid.uuid4().hex
        with self._lock, self._db:
            self._insert_provenance(rid, "backtest", request, provenance)
        return rid

    def run_provenance(self, run_id: str) -> dict[str, Any] | None:
        row = self._one("SELECT * FROM run_provenance WHERE run_id = ?", (run_id,))
        if row is None:
            return None
        return dict(row) | {
            "request": record_json.loads(row["request"]),
            "provenance": record_json.loads(row["provenance"]),
        }

    # ---- replay runs -----------------------------------------------------------------------------

    def stage_replay_dossiers(self, upload_id: str, items: list[tuple[int, dict[str, Any]]]) -> None:
        now = int(time.time() * 1000)
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            self._db.execute("DELETE FROM learning_replay_upload_v1 WHERE stored_at < ?", (now - 7 * 86_400_000,))
            for at, body in items:
                digest = json_sha256(body)
                current = self._db.execute(
                    "SELECT sha256 FROM learning_replay_upload_v1 WHERE upload_id=? AND bar_at=?", (upload_id, at),
                ).fetchone()
                if current and current["sha256"] != digest:
                    raise ValueError("Replay dossier upload conflicts with its checkpoint.")
                self._db.execute(
                    "INSERT INTO learning_replay_upload_v1 VALUES (?,?,?,?,?) "
                    "ON CONFLICT (upload_id,bar_at) DO UPDATE SET stored_at=excluded.stored_at",
                    (upload_id, at, record_json.dumps(body), digest, now),
                )

    def staged_replay_manifest(self, upload_id: str, bars: list[int]) -> str | None:
        rows = self._all("SELECT bar_at, sha256 FROM learning_replay_upload_v1 WHERE upload_id=? ORDER BY bar_at",
                         (upload_id,))
        return json_sha256([row["sha256"] for row in rows]) if [row["bar_at"] for row in rows] == bars else None

    def _staged_replay_records(self, upload_id: str) -> Iterator[tuple[int, dict[str, Any]]]:
        # Called inside add_run's transaction and lock. Iterate the cursor without holding the upload in RAM.
        rows = self._db.execute("SELECT bar_at, body FROM learning_replay_upload_v1 WHERE upload_id=? ORDER BY bar_at",
                                (upload_id,))
        for row in rows:
            yield row["bar_at"], record_json.loads(row["body"])

    def add_run(
        self, run: dict[str, Any], trades: list[dict[str, Any]],
        *, learning_records: Iterable[tuple[dict[str, Any], dict[str, Any] | None, dict[str, Any] | None]] = (),
        upload_id: str | None = None,
        build_learning: Callable[[Iterator[tuple[int, dict[str, Any]]]], Iterable[tuple[dict[str, Any], dict[str, Any] | None, dict[str, Any] | None]]] | None = None,
    ) -> str:
        rid = uuid.uuid4().hex[:16]
        if run["summary"].get("full_window"):
            meta = run["summary"]["provenance"]
            identity = [
                run["venue"],
                run["symbol"],
                run["timeframe"],
                run["fingerprint"],
                meta["code_commit"],
                meta["data_sha256"],
            ]
            rid = hashlib.sha256(record_json.dumps(identity)).hexdigest()[:16]
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self._db.execute("SELECT 1 FROM replay_runs WHERE id=?", (rid,)).fetchone():
                return rid
            self._db.execute(
                "INSERT INTO replay_runs (id,created_at,venue,symbol,timeframe,fingerprint,agent_version,fee_bps,slippage_bps,"
                "first_ts,last_ts,split_ts,decisions,trades,summary) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    rid,
                    int(time.time() * 1000),
                    run["venue"],
                    run["symbol"],
                    run["timeframe"],
                    run["fingerprint"],
                    run["agent_version"],
                    run["fee_bps"],
                    run["slippage_bps"],
                    run["first_ts"],
                    run["last_ts"],
                    run["split_ts"],
                    run["decisions"],
                    len(trades),
                    record_json.dumps(run["summary"]).decode(),
                ),
            )
            self._db.executemany(
                "INSERT INTO replay_trades (run_id,created_at,segment,body) VALUES (?,?,?,?)",
                [(rid, t["created_at"], t["segment"], record_json.dumps(t).decode()) for t in trades],
            )
            provenance = run["summary"].get("provenance")
            if provenance:
                context = {k: v for k, v in run.items() if k != "summary"}
                self._insert_provenance(rid, "replay", context, provenance)
            if upload_id and build_learning:
                learning_records = build_learning(self._staged_replay_records(upload_id))
            for receipt, observed, review in learning_records:
                record_id = f"replay:{rid}:{receipt['analysis']['createdAt']}"
                receipt["analysis"]["id"] = record_id
                self._insert_dossier(record_id, receipt)
                if observed:
                    self._db.execute("INSERT INTO learning_outcomes_v1 VALUES (?, ?, ?)",
                                     (record_id, json_sha256(observed), record_json.dumps(observed)))
                if review:
                    self._db.execute("INSERT INTO learning_reviews_v1 VALUES (?, ?, ?)",
                                     (record_id, json_sha256(review), record_json.dumps(review)))
            # Keep the newest runs per market.
            old = self._db.execute(
                "SELECT id FROM replay_runs WHERE venue=? AND symbol=? AND timeframe=? AND NOT (coalesce(json_extract(summary, '$.archive_verified'),0)=1 AND coalesce(json_extract(summary, '$.full_window'),0)=0) AND NOT EXISTS                 (SELECT 1 FROM paper_positions WHERE replay_id = replay_runs.id) ORDER BY created_at DESC LIMIT -1 OFFSET ?",
                (run["venue"], run["symbol"], run["timeframe"], MAX_RUNS_PER_MARKET),
            ).fetchall()
            for (oid,) in old:
                self._db.execute("DELETE FROM replay_trades WHERE run_id=?", (oid,))
                self._db.execute("DELETE FROM replay_runs WHERE id=?", (oid,))
        return rid

    @staticmethod
    def _run(r: sqlite3.Row) -> dict[str, Any]:
        d = dict(r)
        d["summary"] = record_json.loads(d["summary"])
        if d["summary"].get("archive_verified") and not d["summary"].get("full_window"):
            d["summary"]["label"] = "bounded smoke run"
        return d

    def runs(
        self, venue: str | None, symbol: str | None, timeframe: str | None, limit: int = 20
    ) -> list[dict[str, Any]]:
        q, args = "SELECT * FROM replay_runs", []
        where = []
        for col, val in (("venue", venue), ("symbol", symbol), ("timeframe", timeframe)):
            if val:
                where.append(f"{col} = ?")
                args.append(val)
        if where:
            q += " WHERE " + " AND ".join(where)
        q += " ORDER BY created_at DESC LIMIT ?"
        args.append(limit)
        return [self._run(r) for r in self._all(q, tuple(args))]

    def run(self, rid: str) -> dict[str, Any] | None:
        r = self._one("SELECT * FROM replay_runs WHERE id = ?", (rid,))
        return self._run(r) if r else None

    def save_window_study(self, run_id: str, study: dict[str, Any]) -> None:
        self._exec(
            "UPDATE replay_runs SET summary=json_set(summary,'$.window_study',json(?)) WHERE id=?",
            (record_json.dumps(study).decode(), run_id),
        )

    def save_replay_pool(self, timeframe: str, study: dict[str, Any]) -> None:
        self._exec(
            """INSERT INTO replay_pools(timeframe,body) VALUES(?,?)
               ON CONFLICT(timeframe) DO UPDATE SET body=excluded.body""",
            (timeframe, record_json.dumps(study).decode()),
        )

    def replay_pool(self, timeframe: str) -> dict[str, Any] | None:
        row = self._one("SELECT body FROM replay_pools WHERE timeframe=?", (timeframe,))
        return record_json.loads(row[0]) if row else None

    def pre_holdout_run(self, venue: str, symbol: str, timeframe: str, cutoff: int) -> dict[str, Any] | None:
        row = self._one(
            """SELECT * FROM replay_runs
               WHERE venue=? AND symbol=? AND timeframe=? AND last_ts<?
                 AND json_extract(summary, '$.pre_holdout') = 1
                 AND json_extract(summary, '$.archive_verified') = 1
                 AND json_extract(summary, '$.full_window') = 1
                 AND json_type(summary, '$.stress') = 'object'
                 AND json_extract(summary, '$.provenance.resolution_last_ts') < ?
               ORDER BY created_at DESC, id DESC LIMIT 1""",
            (venue, symbol, timeframe, cutoff, cutoff),
        )
        return self._run(row) if row else None

    def run_trades(self, rid: str, limit: int = 2000) -> list[dict[str, Any]]:
        rows = self._all(
            "SELECT body FROM replay_trades WHERE run_id = ? ORDER BY created_at LIMIT ?", (rid, limit)
        )
        return [record_json.loads(r[0]) for r in rows]
