"""Rate limits and budgets for model calls. Enforced before any request leaves the machine.

Two kinds of limit:

* Per provider, set by the user from the provider's own terms: requests per minute (RPM), requests per day (RPD) and
  tokens per day. A provider at its limit is skipped and the next one in the chain is tried.
* Global budgets, the user's own cost cap across all providers: requests per day and tokens per day. When one is
  used up, no provider is called at all.

A "day" is a UTC calendar day. The per-minute window is kept in memory, so a restart forgets the last minute (a
restart can allow one burst); daily counts are stored and survive restarts.

Token counts come from the provider's ``usage`` field when it sends one. Otherwise they are an estimate of four
characters per token, and the day's total says how many of its tokens were estimated. A call is checked against
its estimated input size before it is sent, so a budget can be passed by at most the length of one answer.
"""

from __future__ import annotations

import math
import time
from collections import deque
from collections.abc import Callable
from typing import Any

from .store import AiStore

#: Shipped defaults for the global budgets. They exist so that a new install cannot spend without bound; the user can
#: raise, lower or (explicitly) remove them.
DEFAULT_BUDGETS: dict[str, int | None] = {"daily_requests": 200, "daily_tokens": 400_000}
BUDGET_KEYS = tuple(DEFAULT_BUDGETS)
MAX_LIMIT = 10_000_000
CHARS_PER_TOKEN = 4


class LimitError(ValueError):
    """A bad limit value. The message is safe to return."""


def utc_day(now: float) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(now))


def estimate_tokens(messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None) -> int:
    chars = sum(len(str(m.get("content") or "")) for m in messages)
    if tools:
        chars += sum(len(str(t)) for t in tools)
    return max(1, math.ceil(chars / CHARS_PER_TOKEN))


def clean_limit(value: Any, name: str, *, allow_none: bool = True) -> int | None:
    """None clears a limit. Otherwise a whole number from 1 to 10 million."""
    if value is None:
        if allow_none:
            return None
        raise LimitError(f"{name} is required")
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_LIMIT:
        raise LimitError(f"{name} must be a whole number from 1 to {MAX_LIMIT:,}, or empty for no limit")
    return value


class Limiter:
    def __init__(self, store: AiStore, clock: Callable[[], float] = time.time) -> None:
        self.store = store
        self.clock = clock
        self._recent: dict[str, deque[float]] = {}

    # ---- budgets -------------------------------------------------------------------------------

    def budgets(self) -> dict[str, int | None]:
        saved = self.store.get_setting("budgets") or {}
        out = dict(DEFAULT_BUDGETS)
        for k in BUDGET_KEYS:
            if k in saved:
                out[k] = saved[k]
        return out

    def set_budgets(self, changes: dict[str, Any]) -> dict[str, int | None]:
        cur = self.budgets()
        for k, v in changes.items():
            if k not in BUDGET_KEYS:
                raise LimitError(f"unknown budget {k!r}")
            cur[k] = clean_limit(v, k)
        self.store.set_setting("budgets", cur)
        return cur

    # ---- usage ---------------------------------------------------------------------------------

    def day(self) -> str:
        return utc_day(self.clock())

    def today(self) -> dict[str, Any]:
        rows = self.store.usage_day(self.day())
        by = {r["provider_id"]: r for r in rows}
        tot = {
            k: sum(r[k] for r in rows)
            for k in ("requests", "failures", "tokens_in", "tokens_out", "tokens_estimated")
        }
        tot["tokens"] = tot["tokens_in"] + tot["tokens_out"]
        return {"day": self.day(), "total": tot, "by_provider": by}

    def _used(self, pid: str | None = None) -> dict[str, int]:
        rows = self.store.usage_day(self.day())
        if pid is not None:
            rows = [r for r in rows if r["provider_id"] == pid]
        return {
            "requests": sum(r["requests"] for r in rows),
            "tokens": sum(r["tokens_in"] + r["tokens_out"] for r in rows),
        }

    # ---- checks --------------------------------------------------------------------------------

    def global_block(self, est_tokens: int) -> str | None:
        b = self.budgets()
        used = self._used()
        rq = b["daily_requests"]
        if rq is not None and used["requests"] >= rq:
            return f"the daily request budget ({rq:,}) is used up; it resets at 00:00 UTC"
        tk = b["daily_tokens"]
        if tk is not None and used["tokens"] + est_tokens > tk:
            return (
                f"the daily token budget ({tk:,}) would be passed ({used['tokens']:,} used, "
                f"about {est_tokens:,} more needed); it resets at 00:00 UTC"
            )
        return None

    def provider_block(self, row: dict[str, Any], est_tokens: int) -> str | None:
        pid = row["id"]
        now = self.clock()
        rpm = row.get("rpm")
        if rpm is not None:
            q = self._recent.setdefault(pid, deque())
            while q and now - q[0] >= 60:
                q.popleft()
            if len(q) >= rpm:
                wait = max(1, math.ceil(60 - (now - q[0])))
                return f"requests per minute limit ({rpm}) reached; next slot in about {wait} s"
        used = self._used(pid)
        rpd = row.get("rpd")
        if rpd is not None and used["requests"] >= rpd:
            return f"requests per day limit ({rpd:,}) reached; resets at 00:00 UTC"
        tpd = row.get("tpd")
        if tpd is not None and used["tokens"] + est_tokens > tpd:
            return f"tokens per day limit ({tpd:,}) would be passed; resets at 00:00 UTC"
        return None

    # ---- recording -----------------------------------------------------------------------------

    def reserve(self, pid: str) -> None:
        """Counts a request as sent. Called just before the call so concurrent callers see it."""
        self.note_request(pid)
        self.store.usage_add(self.day(), pid, requests=1)

    def note_request(self, pid: str) -> None:
        self._recent.setdefault(pid, deque()).append(self.clock())

    def record(
        self, pid: str, *, tokens_in: int, tokens_out: int, estimated: bool, failed: bool = False
    ) -> None:
        self.store.usage_add(
            self.day(),
            pid,
            failures=1 if failed else 0,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            estimated=(tokens_in + tokens_out) if estimated else 0,
        )

    # ---- view ----------------------------------------------------------------------------------

    def view(self, providers: list[dict[str, Any]]) -> dict[str, Any]:
        t = self.today()
        b = self.budgets()
        per: list[dict[str, Any]] = []
        for p in providers:
            u = t["by_provider"].get(p["id"], {})
            q = self._recent.get(p["id"], deque())
            now = self.clock()
            per.append(
                {
                    "id": p["id"],
                    "label": p["label"],
                    "requests": u.get("requests", 0),
                    "failures": u.get("failures", 0),
                    "tokens": u.get("tokens_in", 0) + u.get("tokens_out", 0),
                    "tokens_estimated": u.get("tokens_estimated", 0),
                    "last_minute": sum(1 for x in q if now - x < 60),
                    "rpm": p.get("rpm"),
                    "rpd": p.get("rpd"),
                    "tpd": p.get("tpd"),
                }
            )
        return {
            "day": t["day"],
            "resets": "00:00 UTC",
            "budgets": b,
            "used": {"requests": t["total"]["requests"], "tokens": t["total"]["tokens"]},
            "tokens_estimated": t["total"]["tokens_estimated"],
            "failures": t["total"]["failures"],
            "providers": per,
            "note": "Token counts use the provider's usage field when it sends one, otherwise 4 characters per token.",
        }
