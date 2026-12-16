"""CONNECT-only egress gateway. No access logs, credentials, plaintext HTTP or published ports."""

import asyncio
import ipaddress
import re
import socket
import ssl
import sys
from contextlib import suppress

HOSTS = frozenset(
    [
        "api.binance.com",
        "fapi.binance.com",
        "dapi.binance.com",
        "stream.binance.com",
        "fstream.binance.com",
        "dstream.binance.com",
        "api.bybit.com",
        "stream.bybit.com",
        "www.okx.com",
        "ws.okx.com",
        "api.coinbase.com",
        "api.exchange.coinbase.com",
        "advanced-trade-ws.coinbase.com",
        "api.gateio.ws",
        "fx-api.gateio.ws",
        "query1.finance.yahoo.com",
        "query2.finance.yahoo.com",
        "fc.yahoo.com",
        "api.openai.com",
        "generativelanguage.googleapis.com",
        "api.mistral.ai",
        "api.groq.com",
        "api.together.ai",
        "openrouter.ai",
        "api.cerebras.ai",
        "router.huggingface.co",
        "api.cloudflare.com",
        "api.anthropic.com",
        "api.deepseek.com",
        "api.x.ai",
        "api.fireworks.ai",
        "oauth2.googleapis.com",
        "www.googleapis.com",
        "api.telegram.org",
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "web.push.apple.com",
    ]
)
SLOTS = asyncio.Semaphore(128)


def destination(line):
    m = re.fullmatch(
        rb"CONNECT ([a-zA-Z0-9.-]{1,253}):(443|9443|8443) HTTP/1\.[01]", line
    )
    if not m:
        raise ValueError
    host, port = m[1].decode().lower(), int(m[2])
    if port != 443 and (host, port) not in {
        ("stream.binance.com", 9443),
        ("ws.okx.com", 8443),
    }:
        raise ValueError
    if host not in HOSTS and not re.fullmatch(
        r"[a-z0-9-]{1,63}\.(?:openai\.azure\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)",
        host,
    ):
        raise ValueError
    return host, port


async def connect(host, port):
    rows = await asyncio.get_running_loop().getaddrinfo(
        host, port, type=socket.SOCK_STREAM
    )
    addresses = [ipaddress.ip_address(row[4][0]) for row in rows]
    if not addresses or any(not ip.is_global or ip.is_multicast for ip in addresses):
        raise ValueError
    # Pin the checked address. TLS and hostname verification stay with the caller.
    for ip in sorted(addresses, key=lambda ip: ip.version):
        with suppress(OSError):
            return await asyncio.open_connection(str(ip), port)
    raise OSError


async def pipe(source, sink):
    while data := await asyncio.wait_for(source.read(65536), 120):
        sink.write(data)
        await asyncio.wait_for(sink.drain(), 15)
    if sink.can_write_eof():
        sink.write_eof()


async def handle(reader, writer):
    remote = None
    try:
        if SLOTS.locked():
            return
        async with SLOTS:
            async with asyncio.timeout(10):
                header = await reader.readuntil(b"\r\n\r\n")
                host, port = destination(header.split(b"\r\n", 1)[0])
                upstream, remote = await connect(host, port)
                writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                await writer.drain()
            async with asyncio.TaskGroup() as group:
                group.create_task(pipe(reader, remote))
                group.create_task(pipe(upstream, writer))
    except (
        ValueError,
        OSError,
        asyncio.IncompleteReadError,
        asyncio.LimitOverrunError,
        ExceptionGroup,
    ):
        if remote is None:
            writer.write(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    finally:
        writer.close()
        if remote is not None:
            remote.close()


async def main():
    context = None
    if sys.argv[1:] == ["--tls"]:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain("/run/secrets/egress_cert", "/run/secrets/egress_key")
    elif sys.argv[1:]:
        raise SystemExit(64)
    server = await asyncio.start_server(
        handle,
        "gateway-internal",
        3128,
        limit=8192,
        ssl=context,
        ssl_handshake_timeout=5 if context else None,
    )
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
