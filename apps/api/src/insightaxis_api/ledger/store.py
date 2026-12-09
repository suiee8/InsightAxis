"""SQLite storage for the verdict ledger, alert rules, fired alerts and push subscriptions."""

from __future__ import annotations

import hashlib
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import orjson

from ..feed_integrity import HOLDOUT_END_MS
from ..market_scope import active_market
from ..store import CandleStore
from ..timeframes import Timeframe, last_closed_open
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
)
PAPER_EXTRA = (("fee_bps", "REAL NOT NULL DEFAULT 10"), ("slippage_bps", "REAL NOT NULL DEFAULT 2"))
MAX_RUNS_PER_MARKET = 20
MAX_RULES = 200
MAX_SUBS = 20


class LedgerStore:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(self.path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._db.executescript(SCHEMA)
            have = {r[1] for r in self._db.execute("PRAGMA table_info(ledger)").fetchall()}
            for name, kind in LEDGER_EXTRA:
                if name not in have:
                    self._db.execute(
                        f"ALTER TABLE ledger ADD COLUMN {name} {kind}"
                    )  # names are constants above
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

    def add_ledger(self, row: dict[str, Any]) -> None:
        cols = list(row)
        self._exec(
            f"INSERT OR IGNORE INTO ledger ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",  # noqa: S608 (keys are ours)
            tuple(row[c] for c in cols),
        )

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
            row["verdict_id"]: {"tags": orjson.loads(row["tags"]), "notes": row["notes"]}
            for row in self._all("SELECT verdict_id,tags,notes FROM collection_annotations")
        }

    def annotate_verdict(self, vid: str, tags: list[str], notes: str) -> bool:
        return bool(
            self._exec(
                """INSERT INTO collection_annotations (verdict_id,tags,notes)
               SELECT verdict_id,?,? FROM ledger WHERE verdict_id=?
               ON CONFLICT (verdict_id) DO UPDATE SET tags=excluded.tags,notes=excluded.notes""",
                (orjson.dumps(tags).decode(), notes, vid),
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

    def update_ledger(self, vid: str, **ch: Any) -> bool:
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
        d["params"] = orjson.loads(d["params"])
        d["state"] = orjson.loads(d["state"])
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
                orjson.dumps(rule["params"]).decode(),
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
                orjson.dumps(v).decode() if k in ("params", "state") else (int(v) if k == "enabled" else v)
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
            "UPDATE alert_events SET delivered = ? WHERE id = ?", (orjson.dumps(delivered).decode(), eid)
        )

    def events(self, after_id: int = 0, limit: int = 100) -> list[dict[str, Any]]:
        rows = self._all(
            "SELECT * FROM alert_events WHERE id > ? ORDER BY id DESC LIMIT ?", (after_id, limit)
        )
        return [dict(r) | {"delivered": orjson.loads(r["delivered"])} for r in rows]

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
                orjson.dumps(request).decode(),
                orjson.dumps(provenance).decode(),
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
            "request": orjson.loads(row["request"]),
            "provenance": orjson.loads(row["provenance"]),
        }

    # ---- replay runs -----------------------------------------------------------------------------

    def add_run(self, run: dict[str, Any], trades: list[dict[str, Any]]) -> str:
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
            rid = hashlib.sha256(orjson.dumps(identity)).hexdigest()[:16]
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
                    orjson.dumps(run["summary"]).decode(),
                ),
            )
            self._db.executemany(
                "INSERT INTO replay_trades (run_id,created_at,segment,body) VALUES (?,?,?,?)",
                [(rid, t["created_at"], t["segment"], orjson.dumps(t).decode()) for t in trades],
            )
            provenance = run["summary"].get("provenance")
            if provenance:
                context = {k: v for k, v in run.items() if k != "summary"}
                self._insert_provenance(rid, "replay", context, provenance)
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
        d["summary"] = orjson.loads(d["summary"])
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
            (orjson.dumps(study).decode(), run_id),
        )

    def save_replay_pool(self, timeframe: str, study: dict[str, Any]) -> None:
        self._exec(
            """INSERT INTO replay_pools(timeframe,body) VALUES(?,?)
               ON CONFLICT(timeframe) DO UPDATE SET body=excluded.body""",
            (timeframe, orjson.dumps(study).decode()),
        )

    def replay_pool(self, timeframe: str) -> dict[str, Any] | None:
        row = self._one("SELECT body FROM replay_pools WHERE timeframe=?", (timeframe,))
        return orjson.loads(row[0]) if row else None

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
        return [orjson.loads(r[0]) for r in rows]
