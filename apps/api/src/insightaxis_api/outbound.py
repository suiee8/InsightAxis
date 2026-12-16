"""Outbound policy enforced at connection time."""

import ipaddress
import os
import re
import socket
from urllib.parse import urlsplit

import aiohttp


def checked_proxy(value: str | None, private: bool) -> str | None:
    if private and value != "https://egress:3128":
        raise RuntimeError("Private hosting requires the encrypted egress gateway")
    if value and value not in {"http://egress:3128", "https://egress:3128"}:
        raise RuntimeError("Unapproved outbound proxy")
    return value or None


EGRESS = checked_proxy(
    os.getenv("IA_EGRESS_PROXY"),
    os.getenv("APP_MODE") == "private-host" and os.getenv("IA_ENV") == "production",
)

AI = frozenset(
    """
api.openai.com generativelanguage.googleapis.com api.mistral.ai api.groq.com api.together.ai
openrouter.ai api.cerebras.ai router.huggingface.co api.cloudflare.com api.anthropic.com
api.deepseek.com api.x.ai api.fireworks.ai
""".split()
)
EXCHANGES = frozenset(
    """
api.binance.com fapi.binance.com dapi.binance.com stream.binance.com fstream.binance.com
dstream.binance.com api.bybit.com stream.bybit.com www.okx.com ws.okx.com
api.coinbase.com api.exchange.coinbase.com advanced-trade-ws.coinbase.com
api.gateio.ws fx-api.gateio.ws
""".split()
)


def ai_destination(url, local_port=11434):
    u = urlsplit(url)
    if u.username is not None or u.password is not None or u.fragment or "\\" in url:
        return False
    if u.scheme == "http":
        return u.hostname in {"localhost", "127.0.0.1", "::1"} and u.port == local_port
    return (
        u.scheme == "https"
        and u.port in (443, None)
        and (u.hostname in AI or bool(re.fullmatch(r"[a-z0-9-]{1,63}\.openai\.azure\.com", u.hostname or "")))
    )


class PublicResolver(aiohttp.ThreadedResolver):
    async def resolve(self, host, port=0, family=socket.AF_INET):
        rows = await super().resolve(host, port, family)
        if EGRESS and host == "egress" and port == 3128:
            return rows
        for row in rows:
            ip = ipaddress.ip_address(row["host"])
            if not (ip.is_loopback if host == "localhost" else ip.is_global and not ip.is_multicast):
                raise OSError("Blocked network address")
        return rows


async def exchange_target(session, ctx, params):
    u = params.url
    if (
        u.host not in EXCHANGES
        or u.scheme not in {"https", "wss"}
        or u.user is not None
        or u.port not in {443, 9443, 8443}
    ):
        raise OSError("Blocked exchange destination")


async def no_redirect(session, ctx, params):
    raise OSError("Exchange redirect refused")


class ExchangeTransport:
    """Keep the SDK's lazy initialization and session ownership."""

    def open(self):
        if self.session is None:
            trace = aiohttp.TraceConfig()
            trace.on_request_start.append(exchange_target)
            trace.on_request_redirect.append(no_redirect)
            self.session = aiohttp.ClientSession(
                connector=aiohttp.TCPConnector(resolver=PublicResolver(), limit=24),
                trace_configs=[trace],
                proxy=EGRESS,
                trust_env=False,
            )
        super().open()
