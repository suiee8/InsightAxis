"""SQLite storage for AI providers, the fallback order and saved verdicts.

The API key is stored only as AES-GCM ciphertext (``key_enc``). Nothing here returns it.
"""

from __future__ import annotations

import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, ClassVar

from .. import wire_json

SCHEMA = """
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  preset TEXT NOT NULL,
  base_url TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  model TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  tool_calling INTEGER NOT NULL DEFAULT 0,
  key_enc BLOB,
  last_test TEXT,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS verdicts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  venue TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  source TEXT NOT NULL,
  provider_label TEXT,
  model TEXT,
  bias TEXT NOT NULL,
  packet_hash TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS verdicts_by_symbol ON verdicts (symbol, venue, created_at DESC);
CREATE TABLE IF NOT EXISTS verdict_ledger_outbox (
  verdict_id TEXT PRIMARY KEY REFERENCES verdicts(id)
);
CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  tokens_estimated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_budget (
  day TEXT PRIMARY KEY,
  tokens INTEGER NOT NULL
);
"""
#: Columns added after the first release. Old files get them on start.
PROVIDER_EXTRA = (
    ("rpm", "ALTER TABLE providers ADD COLUMN rpm INTEGER"),
    ("rpd", "ALTER TABLE providers ADD COLUMN rpd INTEGER"),
    ("tpd", "ALTER TABLE providers ADD COLUMN tpd INTEGER"),
    ("task_models", "ALTER TABLE providers ADD COLUMN task_models TEXT NOT NULL DEFAULT '{}'"),
)

MAX_PROVIDERS = 20


class AiStore:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(self.path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._db.executescript(SCHEMA)
            have = {r[1] for r in self._db.execute("PRAGMA table_info(providers)")}
            for name, statement in PROVIDER_EXTRA:
                if name not in have:
                    self._db.execute(statement)
            self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    # ---- providers -----------------------------------------------------------------------------

    @staticmethod
    def _row(r: sqlite3.Row) -> dict[str, Any]:
        d = dict(r)
        d["fields"] = wire_json.loads(d["fields"])
        d["task_models"] = wire_json.loads(d.get("task_models") or "{}")
        d["last_test"] = wire_json.loads(d["last_test"]) if d["last_test"] else None
        d["enabled"] = bool(d["enabled"])
        d["tool_calling"] = bool(d["tool_calling"])
        return d

    def list_providers(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._db.execute("SELECT * FROM providers ORDER BY position, created_at").fetchall()
        return [self._row(r) for r in rows]

    def get_provider(self, pid: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._db.execute("SELECT * FROM providers WHERE id = ?", (pid,)).fetchone()
        return self._row(r) if r else None

    def new_id(self) -> str:
        return uuid.uuid4().hex[:16]

    def add_provider(
        self,
        pid: str,
        *,
        label: str,
        preset: str,
        base_url: str,
        fields: dict[str, str],
        model: str,
        enabled: bool,
        key_enc: bytes | None,
    ) -> None:
        with self._lock:
            n = self._db.execute("SELECT COUNT(*) FROM providers").fetchone()[0]
            if n >= MAX_PROVIDERS:
                raise ValueError(f"at most {MAX_PROVIDERS} providers")
            pos = self._db.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM providers").fetchone()[0]
            self._db.execute(
                "INSERT INTO providers (id,label,preset,base_url,fields,model,enabled,tool_calling,key_enc,last_test,position,created_at)"
                " VALUES (?,?,?,?,?,?,?,0,?,NULL,?,?)",
                (
                    pid,
                    label,
                    preset,
                    base_url,
                    wire_json.dumps(fields).decode(),
                    model,
                    int(enabled),
                    key_enc,
                    pos,
                    int(time.time() * 1000),
                ),
            )
            self._db.commit()

    _UPDATES: ClassVar[dict[str,str]] = {
        "label": "UPDATE providers SET label = ? WHERE id = ?",
        "base_url": "UPDATE providers SET base_url = ? WHERE id = ?",
        "model": "UPDATE providers SET model = ? WHERE id = ?",
        "enabled": "UPDATE providers SET enabled = ? WHERE id = ?",
        "tool_calling": "UPDATE providers SET tool_calling = ? WHERE id = ?",
        "key_enc": "UPDATE providers SET key_enc = ? WHERE id = ?",
        "fields": "UPDATE providers SET fields = ? WHERE id = ?",
        "last_test": "UPDATE providers SET last_test = ? WHERE id = ?",
        "rpm": "UPDATE providers SET rpm = ? WHERE id = ?",
        "rpd": "UPDATE providers SET rpd = ? WHERE id = ?",
        "tpd": "UPDATE providers SET tpd = ? WHERE id = ?",
        "task_models": "UPDATE providers SET task_models = ? WHERE id = ?",
    }

    def update_provider(self, pid: str, **changes: Any) -> bool:
        updates = []
        for k, v in changes.items():
            if k not in self._UPDATES:
                raise KeyError(k)
            if k in ("fields", "last_test", "task_models"):
                v = None if v is None else wire_json.dumps(v).decode()
            if k in ("enabled", "tool_calling"):
                v = int(bool(v))
            updates.append((self._UPDATES[k], v))
        with self._lock, self._db:
            for statement, value in updates:
                if self._db.execute(statement, (value, pid)).rowcount == 0:
                    return False
        return True

    def delete_provider(self, pid: str) -> bool:
        with self._lock:
            cur = self._db.execute("DELETE FROM providers WHERE id = ?", (pid,))
            self._db.commit()
            return cur.rowcount > 0

    def set_order(self, ids: list[str]) -> None:
        with self._lock:
            for i, pid in enumerate(ids):
                self._db.execute("UPDATE providers SET position = ? WHERE id = ?", (i, pid))
            self._db.commit()

    # ---- settings and usage --------------------------------------------------------------------

    def get_setting(self, key: str) -> Any | None:
        with self._lock:
            r = self._db.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return wire_json.loads(r[0]) if r else None

    def set_setting(self, key: str, value: Any) -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, wire_json.dumps(value).decode()),
            )
            self._db.commit()

    def usage_add(
        self,
        day: str,
        pid: str,
        *,
        requests: int = 0,
        failures: int = 0,
        tokens_in: int = 0,
        tokens_out: int = 0,
        estimated: int = 0,
    ) -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO usage (day, provider_id, requests, failures, tokens_in, tokens_out, tokens_estimated)"
                " VALUES (?,?,?,?,?,?,?)"
                " ON CONFLICT(day, provider_id) DO UPDATE SET requests = requests + excluded.requests,"
                " failures = failures + excluded.failures, tokens_in = tokens_in + excluded.tokens_in,"
                " tokens_out = tokens_out + excluded.tokens_out,"
                " tokens_estimated = tokens_estimated + excluded.tokens_estimated",
                (day, pid, requests, failures, tokens_in, tokens_out, estimated),
            )
            self._db.commit()

    def usage_day(self, day: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._db.execute("SELECT * FROM usage WHERE day = ?", (day,)).fetchall()
        return [dict(r) for r in rows]

    def reserve_review(self, day: str, pid: str, tokens: int, *,
                       global_limits: tuple[int | None, int | None] = (None, None),
                       provider_limits: tuple[int | None, int | None] = (None, None)) -> bool:
        if tokens <= 0:
            return False
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            month, today = self._db.execute(
                "SELECT coalesce(sum(tokens),0),coalesce(sum(CASE WHEN day=? THEN tokens END),0) "
                "FROM review_budget WHERE substr(day,1,7)=?", (day, day[:7]),
            ).fetchone()
            if today + tokens > 16_000 or month + tokens > 64_000:
                return False
            global_rq, global_tk, provider_rq, provider_tk = self._db.execute(
                """SELECT coalesce(sum(requests),0),coalesce(sum(tokens_in+tokens_out),0),
                   coalesce(sum(CASE WHEN provider_id=? THEN requests END),0),
                   coalesce(sum(CASE WHEN provider_id=? THEN tokens_in+tokens_out END),0) FROM usage WHERE day=?""",
                (pid, pid, day),
            ).fetchone()
            if any(limit is not None and used + cost > limit for limit, used, cost in (
                (global_limits[0], global_rq, 1), (global_limits[1], global_tk, tokens),
                (provider_limits[0], provider_rq, 1), (provider_limits[1], provider_tk, tokens),
            )):
                return False
            self._db.execute("INSERT INTO review_budget VALUES (?,?) ON CONFLICT(day) DO UPDATE SET tokens=tokens+excluded.tokens",
                             (day, tokens))
            self._db.execute(
                "INSERT INTO usage (day,provider_id,requests,tokens_in,tokens_estimated) VALUES (?,?,1,?,?) "
                "ON CONFLICT(day,provider_id) DO UPDATE SET requests=requests+1,tokens_in=tokens_in+excluded.tokens_in,"
                "tokens_estimated=tokens_estimated+excluded.tokens_estimated", (day, pid, tokens, tokens),
            )
            return True

    def settle_review(self, day: str, pid: str, reserved: int, actual: dict[str, int] | None, failed: bool = False) -> None:
        with self._lock, self._db:
            if actual is None:
                if failed:
                    self._db.execute("UPDATE usage SET failures=failures+1 WHERE day=? AND provider_id=?", (day, pid))
                return
            self._db.execute("UPDATE review_budget SET tokens=tokens+? WHERE day=?",
                             (actual["in"] + actual["out"] - reserved, day))
            self._db.execute("UPDATE usage SET tokens_in=tokens_in+?,tokens_out=tokens_out+?,"
                             "tokens_estimated=tokens_estimated-? WHERE day=? AND provider_id=?",
                             (actual["in"] - reserved, actual["out"], reserved, day, pid))

    # ---- verdicts ------------------------------------------------------------------------------

    def save_verdict(self, v: dict[str, Any], *, queue_projection: bool = False) -> None:
        prov = v.get("provider") or {}
        with self._lock, self._db:
            self._db.execute(
                "INSERT OR IGNORE INTO verdicts (id,created_at,symbol,venue,timeframe,source,provider_label,model,bias,packet_hash,body)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    v["id"],
                    v["createdAt"],
                    v["symbol"],
                    v["venue"],
                    v["timeframe"],
                    v["source"],
                    prov.get("label"),
                    prov.get("model"),
                    v["bias"],
                    v["packetHash"],
                    wire_json.dumps(v).decode(),
                ),
            )
            if queue_projection:
                self._db.execute("INSERT OR IGNORE INTO verdict_ledger_outbox VALUES (?)", (v["id"],))

    def pending_ledger_verdicts(self, limit: int = 128) -> list[str]:
        with self._lock:
            return [row[0] for row in self._db.execute(
                "SELECT verdict_id FROM verdict_ledger_outbox ORDER BY rowid LIMIT ?", (limit,),
            )]

    def complete_ledger_projection(self, verdict_id: str) -> None:
        with self._lock, self._db:
            self._db.execute("DELETE FROM verdict_ledger_outbox WHERE verdict_id=?", (verdict_id,))

    def list_verdicts(self, symbol: str | None, venue: str | None, limit: int) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._db.execute(
                "SELECT json_remove(body, '$.analysisSnapshot') FROM verdicts "
                "WHERE (? IS NULL OR symbol = ?) AND (? IS NULL OR venue = ?) "
                "ORDER BY created_at DESC LIMIT ?",
                (symbol, symbol, venue, venue, limit),
            ).fetchall()
        return [wire_json.loads(r[0]) for r in rows]

    def get_verdict(self, vid: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._db.execute("SELECT body FROM verdicts WHERE id = ?", (vid,)).fetchone()
        return wire_json.loads(r[0]) if r else None
