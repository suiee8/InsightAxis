"""Summaries for the authenticated website. Return timestamps and counts, never keys or paths."""

from typing import Any

from fastapi import APIRouter, Depends, Request

from .market_scope import ACTIVE_MARKETS
from .security import require_token

router = APIRouter(prefix="/api/v1/ops", dependencies=[Depends(require_token)])


@router.get("/status")
def ops_status(request: Request) -> dict[str, Any]:
    state = request.app.state
    providers = state.ai_store.list_providers()
    tests = [row["last_test"] for row in providers if row.get("last_test")]
    return {
        "freshness": [
            {
                "venue": venue,
                "symbol": symbol,
                "last_close": state.store.last_close(venue, symbol, "4h", 14_400_000),
            }
            for venue, symbol in ACTIVE_MARKETS
        ],
        "evidence_configured": state.settings.evidence_dir is not None,
        "ai_configured": state.ai.status()["configured"] > 0,
        "ai_test_at": max((r.get("at") or 0 for r in tests), default=0) or None,
        "alerts": {
            "rules": len(state.ledger.store.rules(enabled_only=True)),
            "push": len(state.ledger.store.subs()),
            "telegram": state.notifier.telegram_configured,
        },
    }
