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

import orjson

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
"""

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
            self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    # ---- providers -----------------------------------------------------------------------------

    @staticmethod
    def _row(r: sqlite3.Row) -> dict[str, Any]:
        d = dict(r)
        d["fields"] = orjson.loads(d["fields"])
        d["last_test"] = orjson.loads(d["last_test"]) if d["last_test"] else None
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
                    orjson.dumps(fields).decode(),
                    model,
                    int(enabled),
                    key_enc,
                    pos,
                    int(time.time() * 1000),
                ),
            )
            self._db.commit()

    _COLUMNS: ClassVar[frozenset[str]] = frozenset(
        {"label", "base_url", "model", "enabled", "tool_calling", "key_enc", "fields", "last_test"}
    )

    def update_provider(self, pid: str, **changes: Any) -> bool:
        sets: list[str] = []
        args: list[Any] = []
        for k, v in changes.items():
            if k not in self._COLUMNS:
                raise KeyError(k)
            if k in ("fields", "last_test"):
                v = None if v is None else orjson.dumps(v).decode()
            if k in ("enabled", "tool_calling"):
                v = int(bool(v))
            sets.append(f"{k} = ?")
            args.append(v)
        if not sets:
            return True
        with self._lock:
            cur = self._db.execute(f"UPDATE providers SET {', '.join(sets)} WHERE id = ?", (*args, pid))  # noqa: S608 (column names are whitelisted)
            self._db.commit()
            return cur.rowcount > 0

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

    # ---- verdicts ------------------------------------------------------------------------------

    def save_verdict(self, v: dict[str, Any]) -> None:
        prov = v.get("provider") or {}
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO verdicts (id,created_at,symbol,venue,timeframe,source,provider_label,model,bias,packet_hash,body)"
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
                    orjson.dumps(v).decode(),
                ),
            )
            self._db.commit()

    def list_verdicts(self, symbol: str | None, venue: str | None, limit: int) -> list[dict[str, Any]]:
        q = "SELECT body FROM verdicts"
        where, args = [], []
        if symbol:
            where.append("symbol = ?")
            args.append(symbol)
        if venue:
            where.append("venue = ?")
            args.append(venue)
        if where:
            q += " WHERE " + " AND ".join(where)
        q += " ORDER BY created_at DESC LIMIT ?"
        with self._lock:
            rows = self._db.execute(q, (*args, limit)).fetchall()
        return [orjson.loads(r[0]) for r in rows]

    def get_verdict(self, vid: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._db.execute("SELECT body FROM verdicts WHERE id = ?", (vid,)).fetchone()
        return orjson.loads(r[0]) if r else None
