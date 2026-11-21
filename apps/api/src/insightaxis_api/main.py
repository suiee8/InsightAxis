"""FastAPI application factory."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from . import __version__
from .config import Settings, get_settings
from .logging_setup import configure_logging
from .middleware import (
    RateLimitMiddleware,
    RequestLogMiddleware,
    SecurityHeadersMiddleware,
    TokenBucketLimiter,
)
from .providers import CcxtHistoryProvider, HistoryProvider
from .routes import router

log = logging.getLogger("insightaxis")


def create_app(
    settings: Settings | None = None, providers: dict[str, HistoryProvider] | None = None
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        owned = providers is None
        app.state.providers = (
            {v: CcxtHistoryProvider(v, timeout_ms=settings.ccxt_timeout_ms) for v in settings.venues}
            if owned
            else providers
        )
        log.info("startup", extra={"version": __version__, "venues": list(app.state.providers)})
        try:
            yield
        finally:
            if owned:
                for p in app.state.providers.values():
                    await p.close()
            log.info("shutdown")

    app = FastAPI(
        title="InsightAxis API",
        version=__version__,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.include_router(router)

    # The last added middleware is outermost. Effective order per request:
    # log -> CORS -> security headers -> rate limit -> gzip -> route.
    # CORS wraps the limiter so browsers can read 429 responses.
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(
        RateLimitMiddleware,
        limiter=TokenBucketLimiter(settings.rate_limit_per_min, settings.rate_limit_burst),
    )
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET"],
        allow_headers=["content-type"],
        allow_credentials=False,
        max_age=600,
    )
    app.add_middleware(RequestLogMiddleware)
    return app


app = create_app()
