"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.responses import JSONResponse

from . import __version__
from .ai.client import StreamTransport, Transport, aiohttp_stream_transport, aiohttp_transport
from .ai.crypto import KeyBox, load_master_secret
from .ai.routes import router as ai_router
from .ai.service import AiService
from .ai.store import AiStore
from .alerts.dispatch import Notifier
from .alerts.push import load_vapid
from .alerts.routes import router as alerts_router
from .backtest.routes import router as backtest_router
from .boundary import Boundary, validate_query
from .clock import ClockMonitor
from .config import Settings, get_settings
from .evidence_archive import EvidenceArchive
from .history import HistoryService
from .ledger.adaptive import worker as adaptive_worker
from .ledger.edge import load_holdout
from .ledger.manual_perp import run_manual
from .ledger.post_trade_review import provider_review_loop
from .ledger.quant_routes import router as quant_router
from .ledger.quant_studies import QuantStudies
from .ledger.quant_worker import run_quant
from .ledger.replay_routes import router as replay_router
from .ledger.routes import router as ledger_router
from .ledger.service import LedgerService
from .ledger.shadow_routes import router as shadow_router
from .ledger.store import LedgerStore
from .logging_setup import configure_logging
from .market_scope import ACTIVE_MARKETS, active_market
from .middleware import (
    BodyLimitMiddleware,
    RateLimitMiddleware,
    RequestLogMiddleware,
    SecurityHeadersMiddleware,
    TokenBucketLimiter,
)
from .ops import router as ops_router
from .privacy import router as privacy_router
from .private_host import PrivateHostMiddleware
from .providers import Provider, build_providers
from .relay import RelayHub
from .routes import router
from .search import SymbolSearch
from .security import load_api_token
from .store import CandleStore

log = logging.getLogger("insightaxis")


def create_app(
    settings: Settings | None = None,
    providers: dict[str, Provider] | None = None,
    *,
    store: CandleStore | None = None,
    pro_factory: Any = None,
    clock_interval_s: float = 300.0,
    ai_transport: Transport | None = None,
    ai_stream_transport: StreamTransport | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    if settings.app_mode == "demo":
        raise ValueError("Demo uses the read-only web snapshot server. Do not start FastAPI.")
    if settings.env.lower() in ("production", "prod") and settings.app_mode != "private-host":
        raise ValueError("Production API requires private-host mode.")
    if settings.app_mode == "private-host":
        from .security import require_strong_keys

        require_strong_keys(settings.auth_secret, settings.api_token, settings.master_secret)
        if settings.ai_allow_private_urls:
            raise ValueError("Private-host AI providers must use public HTTPS URLs.")

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        owned = providers is None
        allowed_venues = {venue for venue, _ in ACTIVE_MARKETS}
        venues = [venue for venue in settings.venues if venue in allowed_venues]
        provs = build_providers(venues, timeout_ms=settings.ccxt_timeout_ms) if owned else providers
        st = store or CandleStore(settings.db_path)
        app.state.providers = provs
        app.state.store = st
        app.state.archive = EvidenceArchive(settings.evidence_dir, settings.evidence_end)
        app.state.history = HistoryService(st, provs)
        app.state.search = SymbolSearch(provs)
        app.state.clock = ClockMonitor(provs, interval_s=clock_interval_s)
        app.state.relay = RelayHub(provs, settings, pro_factory=pro_factory)
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        app.state.api_token = load_api_token(
            settings.api_token.get_secret_value() if settings.api_token else None,
            settings.token_path,
            int(settings.api_token_file_mode, 8),
        )
        ai_store = AiStore(settings.ai_db_path)
        secret = settings.master_secret.get_secret_value() if settings.master_secret else None
        app.state.ai_store = ai_store
        from .outbound import ai_destination

        def provider_destination(url):
            return ai_destination(url) and (settings.app_mode == "local" or url.startswith("https://"))

        transport = ai_transport or aiohttp_transport(allow_private=False, destination=provider_destination)
        app.state.ai = AiService(
            ai_store,
            KeyBox(load_master_secret(secret, settings.data_dir)),
            transport,
            timeout_s=settings.ai_timeout_s,
            allow_private=settings.ai_allow_private_urls,
            master_from="env" if secret else "generated",
            stream_transport=ai_stream_transport
            or aiohttp_stream_transport(allow_private=False, destination=provider_destination),
        )
        if not secret:
            log.warning(
                "IA_MASTER_SECRET is not set: saved AI provider keys are encrypted with a random secret "
                "stored in the data directory next to the database. A copied data volume exposes them."
            )
        ledger_store = LedgerStore(settings.data_dir / "ledger.sqlite")
        ledger_store.model_registry_root = settings.quant_research_dir or settings.data_dir / "quant-research"
        app.state.quant = QuantStudies(settings.data_dir / "quant-paper.sqlite")
        for rule in ledger_store.rules(enabled_only=True):
            if not active_market(rule["venue"], rule["symbol"]):
                ledger_store.update_rule(rule["id"], enabled=False)
        app.state.ledger = LedgerService(
            ledger_store,
            ai_store,
            lambda: getattr(app.state, "history", None),
            load_holdout(settings.approved_holdout_file),
        )
        tg = settings.telegram_bot_token.get_secret_value() if settings.telegram_bot_token else None
        from .alerts.push import endpoint_allowed

        def notification_target(url):
            return endpoint_allowed(url, ("api.telegram.org", *settings.push_extra_hosts))

        app.state.notifier = Notifier(
            ledger_store,
            ai_transport or aiohttp_transport(allow_private=False, destination=notification_target),
            load_vapid(settings.data_dir / "vapid.pem", settings.vapid_subject),
            telegram_token=tg,
            telegram_chat=settings.telegram_chat_id,
            extra_push_hosts=tuple(settings.push_extra_hosts),
        )
        ledger_task = asyncio.create_task(
            app.state.ledger.loop(settings.ledger_interval_s),
            name="ledger-resolver",
        )
        shadow_task = asyncio.create_task(
            app.state.ledger.shadow_loop(
                min(settings.ledger_interval_s, 60),
                calibration_watch=settings.learning_shadow_enabled and settings.app_mode != "demo",
            ),
            name="shadow-settlement",
        )
        reviewer_task = None
        manual_task = None
        if settings.app_mode != "demo":
            manual_task = asyncio.create_task(
                run_manual(app.state.quant, app.state.history),
                name="discretionary-paper",
            )
        adaptive_task = None
        quant_task = None
        if settings.learning_shadow_enabled and settings.app_mode != "demo":
            # One fitting slot shared by two serial producers. Each can enqueue at most one job.
            fit_slot = asyncio.Lock()
            adaptive_task = asyncio.create_task(
                adaptive_worker(app.state.quant, app.state.history, settings, fit_slot=fit_slot),
                name="adaptive",
            )
            quant_task = asyncio.create_task(
                run_quant(app.state.quant, app.state.history, fit_slot=fit_slot),
                name="quant-paper",
            )
        if settings.learning_review_provider_enabled and settings.app_mode != "demo":
            reviewer_task = asyncio.create_task(
                provider_review_loop(ledger_store, app.state.ai),
                name="post-trade-review",
            )
        app.state.required_tasks = [
            t
            for t in (ledger_task, shadow_task, manual_task, adaptive_task, quant_task, reviewer_task)
            if t is not None
        ]
        app.state.clock.start()
        # Load exchange market lists in the background so the first search is fast.
        prewarm = asyncio.create_task(_prewarm(provs), name="prewarm-markets")
        log.info("startup", extra={"version": __version__, "venues": list(provs), "store": st.path})
        try:
            yield
        finally:
            prewarm.cancel()
            ledger_task.cancel()
            shadow_task.cancel()
            if manual_task is not None:
                manual_task.cancel()
                await asyncio.gather(manual_task, return_exceptions=True)
            if adaptive_task is not None:
                adaptive_task.cancel()
                await asyncio.gather(adaptive_task, return_exceptions=True)
            if quant_task is not None:
                quant_task.cancel()
                await asyncio.gather(quant_task, return_exceptions=True)
            if reviewer_task is not None:
                reviewer_task.cancel()
                await asyncio.gather(reviewer_task, return_exceptions=True)
            await asyncio.gather(shadow_task, return_exceptions=True)
            await app.state.clock.stop()
            await app.state.relay.close()
            if owned:
                for p in provs.values():
                    await p.close()
            ai_store.close()
            ledger_store.close()
            if store is None:
                st.close()
            log.info("shutdown")

    app = FastAPI(
        title="InsightAxis API",
        version=__version__,
        lifespan=lifespan,
        dependencies=[Depends(validate_query)],
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        redirect_slashes=False,
    )

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return JSONResponse({"detail": "Invalid request."}, 422)

    app.state.settings = settings
    app.include_router(router)
    app.include_router(privacy_router)
    app.include_router(ops_router)
    app.include_router(ai_router)
    app.include_router(ledger_router)
    app.include_router(shadow_router)
    app.include_router(quant_router)
    app.include_router(replay_router)
    app.include_router(backtest_router)
    app.include_router(alerts_router)

    # The last added middleware is outermost. Effective order per request:
    # log -> CORS -> security headers -> rate limit -> gzip -> route.
    # CORS wraps the limiter so browsers can read 429 responses.
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(BodyLimitMiddleware, max_bytes=settings.max_body_bytes)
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
    if settings.app_mode == "private-host" and settings.api_token:
        from .sessions import Sessions

        sessions = Sessions(
            settings.data_dir / "sessions.sqlite",
            settings.auth_secret.get_secret_value() if settings.auth_secret else "",
            settings.allowed_emails,
            settings.workspace_owner,
        )
        app.state.sessions = sessions
        app.add_middleware(PrivateHostMiddleware, sessions=sessions)
    app.add_middleware(Boundary, settings=settings)
    return app


async def _prewarm(providers: dict[str, Provider]) -> None:
    async def one(venue: str, p: Provider) -> None:
        loader = getattr(p, "_markets", None)
        if loader is None:
            return
        try:
            await loader()
        except Exception as e:
            log.warning("market prewarm failed", extra={"venue": venue, "error": type(e).__name__})

    await asyncio.gather(*(one(v, p) for v, p in providers.items()))


app = create_app()
