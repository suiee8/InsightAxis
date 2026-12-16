"""Private-host authentication store. Only hashed handles ever reach SQLite."""

import hashlib
import hmac
import logging
import re
import secrets
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path

IDLE = 1800
ABSOLUTE = 28800
FRESH = 300
SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts(email TEXT PRIMARY KEY, subject TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS removed_accounts(email_hash TEXT PRIMARY KEY, binding_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
 digest TEXT PRIMARY KEY, subject TEXT NOT NULL, email TEXT NOT NULL, started INTEGER NOT NULL,
 issued INTEGER NOT NULL, expires INTEGER NOT NULL, elevated_until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS challenges (digest TEXT PRIMARY KEY, parent TEXT, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS requests (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
 at INTEGER NOT NULL, actor TEXT, event TEXT NOT NULL, outcome TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_time ON audit(at,event);
"""
MARKET = r"(?:time|instrument|candles|quotes|heatmap|derivatives|symbols/search)"
WORK = {
    "GET": MARKET
    + r"|alerts/rules|verdicts/[a-f0-9]{64}|ledger/calibration|ai/status|evidence/stats/replay-breakdown",
    "POST": (
        r"alerts/fired|(?:evidence/paper|learning/(?:shadow|quant))/(?:claim|finish)|"
        r"verdicts|ai/complete"
    ),
    "PUT": r"alerts/rules/[a-f0-9-]{8,64}/state",
}
OWNER = {
    "GET": (
        r"ops/status|ai/(?:presets|status|chain|usage|budgets|env|"
        r"providers(?:/[a-f0-9]{8,32}/models)?)|verdicts(?:/[A-Za-z0-9-]{8,64})?|"
        r"evidence/(?:health|live-venues|stats(?:/(?:calibration|comparison|breakdown|paper|pool|"
        r"replay-breakdown))?)|ledger(?:/(?:calibration|comparison|breakdown|paper|"
        r"run-provenance/[a-f0-9]{16,32}))?|learning/(?:overview|attribution|trials|weekly|shadow|"
        r"shadow/cycle|verdicts/[A-Za-z0-9:-]{8,100}|quant(?:/(?:assessment|research|evidence|"
        r"adaptive|journal|manual|frame|automation/(?:health|coverage|summary|diagnostics)))?)|"
        r"replay/(?:runs(?:/[a-f0-9]{8,32})?|stats)|backtest/strategies|alerts/(?:status|events|"
        r"rules)"
    ),
    "POST": (
        r"privacy|ai/(?:complete|stream|env/import|providers(?:/[a-f0-9]{8,32}/test)?)|verdicts|"
        r"evidence/paper/watch|ledger/(?:resolve|[A-Za-z0-9-]{8,64}/risk)|learning/(?:hypotheses|"
        r"quant/(?:warm|snapshot|track/[a-f0-9]{64}|manual/[a-f0-9]{64}/[a-f0-9]{64}|"
        r"adaptive/(?:pause|resume|restore|rollback)|automation/(?:pause|resume|refresh)))|"
        r"replay/runs|backtest|alerts/(?:rules|test|push/(?:subscribe|unsubscribe))"
    ),
    "PUT": (
        r"ai/(?:budgets|chain|chains/(?:verdict|chat|post_trade_review))|"
        r"ledger/[A-Za-z0-9-]{8,64}/annotation|replay/dossiers/[a-f0-9]{64}"
    ),
    "PATCH": r"ai/providers/[a-f0-9]{8,32}|alerts/rules/[a-f0-9-]{8,64}",
    "DELETE": r"ai/providers/[a-f0-9]{8,32}|alerts/rules/[a-f0-9-]{8,64}",
}


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def permitted(method, path, role, fresh):
    if not path.startswith("/api/v1/"):
        return False
    name = path[8:]
    if method == "GET" and role in ("member", "owner", "worker") and re.fullmatch(MARKET, name):
        return True
    policy = WORK if role == "worker" else OWNER if role == "owner" else {}
    if method not in policy or not re.fullmatch(policy[method], name):
        return False
    sensitive = method == "DELETE" or (
        name.startswith(
            (
                "privacy",
                "ai/providers",
                "ai/env",
                "ai/budgets",
                "ai/chain",
                "learning/quant/adaptive",
                "learning/quant/automation",
            )
        )
        and method != "GET"
    )
    return fresh or not sensitive


class Sessions:
    def __init__(self, path: Path, secret: str, allowed: str, owner: str):
        self.path = path
        self.secret = secret.encode()
        self.allowed = {x.strip().lower() for x in allowed.split(",") if x.strip()}
        import threading

        from .middleware import TokenBucketLimiter

        self.lock = threading.Lock()
        self.users = TokenBucketLimiter(600, 120)
        self.checks = TokenBucketLimiter(600, 120)
        self.owner = owner.strip().lower()
        if len(self.secret) < 32 or not self.allowed or self.owner not in self.allowed:
            raise ValueError("Private identity configuration is incomplete")
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript(SCHEMA)
            for row in db.execute("SELECT DISTINCT email FROM sessions").fetchall():
                if row["email"] not in self.allowed:
                    db.execute("DELETE FROM sessions WHERE email=?", (row["email"],))

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.path, timeout=3)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN IMMEDIATE")
            yield db

    def ready(self):
        if not self.path.is_file():
            return False
        try:
            with closing(
                sqlite3.connect(self.path.absolute().as_uri() + "?mode=ro", uri=True, timeout=1)
            ) as db:
                db.execute("SELECT digest FROM sessions LIMIT 0")
            return True
        except (ValueError, sqlite3.Error):
            return False

    def mac(self, text):
        return hmac.new(self.secret, text, hashlib.sha256).hexdigest()

    def audit(self, db, now, subject, event, outcome):
        actor = self.mac(("audit:" + subject).encode()) if subject else None
        db.execute("INSERT INTO audit VALUES(?,?,?,?)", (now, actor, event, outcome))
        if outcome in ("denied", "missing"):
            # One alert per ten failures in the current five-minute UTC window.
            count = db.execute(
                "SELECT COUNT(*) FROM audit WHERE at>=? AND outcome IN ('denied','missing')",
                (now - now % 300,),
            ).fetchone()[0]
            if count and count % 10 == 0:
                logging.getLogger("insightaxis.audit").warning("security-threshold")

    def current(self, db, handle, now):
        row = db.execute(
            "SELECT * FROM sessions WHERE digest=? AND expires>?", (digest(handle), now)
        ).fetchone()
        return row if row and row["email"] in self.allowed else None

    def authorize(self, handle, worker, method, path):
        now = int(time.time())
        with self.connect() as db:
            row = self.current(db, handle, now) if handle else None
            if not row and not worker:
                self.audit(db, now, None, "authorization", "missing")
                return 401
            with self.lock:
                if self.users.take("worker" if worker else row["subject"]):
                    return 429
            role = "worker" if worker else "owner" if row["email"] == self.owner else "member"
            ok = permitted(method, path, role, bool(row and row["elevated_until"] > now))
            if not ok or (not worker and method != "GET"):
                # Only log fixed operation classes, never identifiers, parameters or payloads.
                action = next(
                    (
                        x
                        for x in (
                            "privacy",
                            "ai/providers",
                            "ai/env",
                            "ai/budgets",
                            "ai/chain",
                            "learning/quant/adaptive",
                            "learning/quant/automation",
                            "alerts",
                            "ledger",
                            "verdicts",
                            "replay",
                        )
                        if path.startswith("/api/v1/" + x)
                    ),
                    "other",
                )
                self.audit(
                    db,
                    now,
                    row["subject"] if row else None,
                    method + " " + action if ok else "authorization",
                    "allowed" if ok else "denied",
                )
            return 200 if ok else 403

    def command(self, params):
        now = int(time.time())
        op = params["op"]
        handle = params.get("handle", "")
        with self.connect() as db:
            if abs(params["at"] - now) > 30:
                return None
            db.execute("DELETE FROM requests WHERE expires<?", (now,))
            if not db.execute(
                "INSERT OR IGNORE INTO requests VALUES(?,?)", (digest(params["request"]), now + 65)
            ).rowcount:
                return None
            row = self.current(db, handle, now)
            subject = row["subject"] if row else None
            # State and issue receipts share a table, never a digest namespace.
            # A state must not be usable as an issuance proof or conversely.
            if op == "begin":
                db.execute("DELETE FROM challenges WHERE expires<=?", (now,))
                db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
                attempts = db.execute(
                    "SELECT count(*) FROM audit WHERE event='begin' AND at>?", (now - 60,)
                ).fetchone()[0]
                if attempts >= 30 or (handle and not row):
                    self.audit(db, now, subject, "login-limit", "denied")
                    return None
                if not db.execute(
                    "INSERT OR IGNORE INTO challenges VALUES(?,?,?)",
                    (digest("state:v2:" + params["state"]), digest(handle) if handle else None, now + 600),
                ).rowcount:
                    return None
                self.audit(db, now, subject, op, "allowed")
                return {"ok": True}
            if op == "consume":
                challenge = db.execute(
                    "DELETE FROM challenges WHERE digest=? RETURNING *",
                    (digest("state:v2:" + params["state"]),)
                ).fetchone()
                valid = bool(
                    challenge
                    and challenge["expires"] > now
                    and challenge["parent"] == (digest(handle) if handle else None)
                    and (not handle or row)
                )
                self.audit(db, now, subject, "challenge", "allowed" if valid else "denied")
                if not valid:
                    return None
                receipt = secrets.token_urlsafe(32)
                db.execute(
                    "INSERT INTO challenges VALUES(?,?,?)",
                    (digest("grant:v2:" + receipt), challenge["parent"], now + 30),
                )
                return {"receipt": receipt}
            if op == "failure":
                self.audit(db, now, subject, "login", "denied")
                return {"ok": True}
            if op == "issue":
                consumed = db.execute(
                    "DELETE FROM challenges WHERE digest=? RETURNING *",
                    (digest("grant:v2:" + params["receipt"]),),
                ).fetchone()
                if (
                    not consumed
                    or consumed["expires"] <= now
                    or consumed["parent"] != (digest(handle) if handle else None)
                ):
                    return None
                email = params["email"]
                sub = params["sub"]
                proof = params.get("proof", 0)
                if (
                    email not in self.allowed
                    or not sub
                    or (
                        handle
                        and (
                            not row
                            or subject != sub
                            or row["email"] != email
                            or not now - 60 <= proof <= now + 5
                        )
                    )
                ):
                    self.audit(db, now, subject, "login", "denied")
                    return None
                removed = db.execute(
                    "SELECT binding_hash FROM removed_accounts WHERE email_hash=?", (digest(email),)
                ).fetchone()
                if removed and not hmac.compare_digest(removed[0], digest(email + "\0" + sub)):
                    self.audit(db, now, sub, "subject mismatch", "denied")
                    return None
                db.execute("INSERT OR IGNORE INTO accounts VALUES(?,?)", (email, sub))
                if not db.execute(
                    "SELECT 1 FROM accounts WHERE email=? AND subject=?", (email, sub)
                ).fetchone():
                    self.audit(db, now, sub, "subject mismatch", "denied")
                    return None
                started = now
                elevated = proof + FRESH if handle else 0
                self.audit(db, now, sub, "step-up" if handle else "login", "allowed")
            elif not row:
                return None
            elif op == "check":
                with self.lock:
                    if self.checks.take(subject):
                        return None
                return {"owner": row["email"] == self.owner, "fresh": row["elevated_until"] > now}
            elif op in ("logout", "everywhere"):
                if op == "everywhere":
                    db.execute("DELETE FROM sessions WHERE subject=?", (subject,))
                else:
                    db.execute("DELETE FROM sessions WHERE digest=?", (digest(handle),))
                self.audit(db, now, subject, op, "allowed")
                return {"ok": True}
            elif op in ("personal-export", "personal-delete", "browser-clear"):
                confirmed = op == "personal-export" or params.get("confirmation") == (
                    "CLEAR BROWSER" if op == "browser-clear" else "DELETE PROFILE"
                )
                if row["elevated_until"] <= now or not confirmed:
                    self.audit(db, now, subject, op, "denied")
                    return None
                if op == "browser-clear":
                    self.audit(db, now, subject, op, "allowed")
                    return {"ok": True}
                email = row["email"]
                if op == "personal-export":
                    self.audit(db, now, subject, op, "allowed")
                    actor = self.mac(("audit:" + subject).encode())
                    history = db.execute(
                        "SELECT event,outcome,COUNT(*) AS count,MAX(at) AS last_at FROM audit "
                        "WHERE actor=? GROUP BY event,outcome ORDER BY event,outcome",
                        (actor,),
                    )
                    count = db.execute(
                        "SELECT count(*) FROM sessions WHERE subject=? AND expires>?", (subject, now)
                    ).fetchone()[0]
                    return {
                        "profile": {
                            "email": email,
                            "googleSubject": subject,
                            "owner": email == self.owner,
                            "activeSessions": count,
                            "securitySummary": [dict(r) for r in history],
                        }
                    }
                # A newly assigned address must never inherit an existing private workspace.
                db.execute(
                    "INSERT OR REPLACE INTO removed_accounts VALUES(?,?)",
                    (digest(email), digest(email + "\0" + subject)),
                )
                db.execute(
                    "DELETE FROM challenges WHERE parent IN (SELECT digest FROM sessions WHERE subject=?)",
                    (subject,),
                )
                db.execute("DELETE FROM sessions WHERE subject=?", (subject,))
                db.execute("DELETE FROM accounts WHERE subject=? AND email=?", (subject, email))
                db.execute(
                    "UPDATE audit SET actor=NULL WHERE actor=?", (self.mac(("audit:" + subject).encode()),)
                )
                self.audit(db, now, None, op, "completed")
                return {"ok": True}
            elif op == "export":
                ok = row["email"] == self.owner and row["elevated_until"] > now
                self.audit(db, now, subject, "export", "allowed" if ok else "denied")
                return {"ok": True} if ok else None
            elif op == "renew":
                if now - row["issued"] < IDLE // 2:
                    return {"ok": True}
                sub, email, started, elevated = subject, row["email"], row["started"], row["elevated_until"]
            else:
                return None
            if handle:
                db.execute("DELETE FROM sessions WHERE digest=?", (digest(handle),))
            token = secrets.token_urlsafe(32)
            expires = min(started + ABSOLUTE, now + IDLE)
            db.execute(
                "INSERT INTO sessions VALUES(?,?,?,?,?,?,?)",
                (digest(token), sub, email, started, now, expires, elevated),
            )
            return {"token": token, "maxAge": expires - now}
