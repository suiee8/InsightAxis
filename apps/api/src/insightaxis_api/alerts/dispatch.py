"""Delivery of a fired alert: Web Push to every subscribed browser, and Telegram when configured."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from .. import wire_json
from ..ai.client import ProviderError, Transport, UnsafeUrl, redact
from ..ledger.store import LedgerStore
from .push import Vapid, encrypt, endpoint_allowed, request_headers

log = logging.getLogger("insightaxis.alerts")


class Notifier:
    def __init__(
        self,
        store: LedgerStore,
        transport: Transport,
        vapid: Vapid,
        *,
        telegram_token: str | None = None,
        telegram_chat: str | None = None,
        extra_push_hosts: tuple[str, ...] = (),
        timeout_s: float = 15.0,
    ) -> None:
        self.store = store
        self.transport = transport
        self.vapid = vapid
        self._token = telegram_token or None
        self._chat = telegram_chat or None
        self.extra_hosts = extra_push_hosts
        self.timeout_s = timeout_s

    @property
    def telegram_configured(self) -> bool:
        return bool(self._token and self._chat)

    async def _push_one(self, sub: dict[str, Any], body: bytes) -> str:
        endpoint = sub["endpoint"]
        if not endpoint_allowed(endpoint, self.extra_hosts):
            return "blocked"
        try:
            data = encrypt(body, sub["p256dh"], sub["auth"])
            res = await self.transport(
                "POST", endpoint, request_headers(self.vapid, endpoint), data, self.timeout_s
            )
        except (ProviderError, UnsafeUrl, ValueError):
            return "failed"
        except Exception:
            return "failed"
        if res.status in (404, 410):
            self.store.delete_sub(endpoint)  # the browser unsubscribed
            return "gone"
        return "sent" if 200 <= res.status < 300 else "failed"

    async def push(self, title: str, body: str, data: dict[str, Any]) -> dict[str, int]:
        subs = self.store.subs()
        payload = wire_json.dumps({"title": title[:120], "body": body[:300], "data": data})
        results = await asyncio.gather(*(self._push_one(s, payload) for s in subs))
        return {k: results.count(k) for k in ("sent", "failed", "blocked", "gone") if results.count(k)}

    async def telegram(self, title: str, body: str) -> str:
        if not self.telegram_configured:
            return "off"
        secrets = [self._token or ""]
        try:
            res = await self.transport(
                "POST",
                f"https://api.telegram.org/bot{self._token}/sendMessage",
                {"content-type": "application/json"},
                wire_json.dumps(
                    {
                        "chat_id": self._chat,
                        "text": f"{title}\n{body}"[:4000],
                        "disable_web_page_preview": True,
                    }
                ),
                self.timeout_s,
            )
        except Exception as e:
            return redact(f"error: {type(e).__name__}", secrets)
        return "sent" if 200 <= res.status < 300 else f"error: HTTP {res.status}"

    async def notify(self, event: dict[str, Any]) -> dict[str, Any]:
        """Sends to every channel. One channel failing never blocks the others or the in-app feed."""
        data = {
            "symbol": event["symbol"],
            "venue": event["venue"],
            "timeframe": event["timeframe"],
            "event_id": event.get("id"),
        }
        push, tg = await asyncio.gather(
            self.push(event["title"], event["body"], data), self.telegram(event["title"], event["body"])
        )
        out = {"push": push, "telegram": tg}
        log.info(
            "alert delivered",
            extra={
                "event": event.get("id"),
                "push": push,
                "telegram": tg if tg in ("sent", "off") else "failed",
            },
        )
        return out
