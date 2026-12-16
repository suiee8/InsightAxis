"""Owner-managed workspace fields. No raw databases, provider keys or engine artifacts."""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from .security import require_token

router = APIRouter()
log = logging.getLogger("insightaxis.privacy")


class Export(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["export"]


class Clear(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["clear"]
    confirmation: Literal["CLEAR WORKSPACE DATA"]


def selected(row, keys):
    return {key: row[key] for key in keys if key in row}


@router.post("/api/v1/privacy", dependencies=[Depends(require_token)])
def workspace(body: Export | Clear, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    state = request.app.state
    store = state.ledger.store
    outcome = "failed"
    try:
        annotations = store.collection_annotations()
        rules = store.rules()
        subs = store.subs()
        if body.action == "export":
            result = {
                "version": 1,
                "collectionNotes": annotations,
                "alertRules": [
                    selected(
                        r,
                        ("label", "enabled", "venue", "symbol", "timeframe", "kind", "params", "created_at"),
                    )
                    for r in rules
                ],
                "pushSubscriptionCount": len(subs),
                "providers": [
                    selected(p, ("label", "preset", "model", "enabled")) for p in state.ai.providers()
                ],
            }
        else:
            # All operations are retryable. Never delete source verdicts or projections.
            for key in tuple(annotations):
                if not store.annotate_verdict(key, [], ""):
                    raise HTTPException(409, "A collection entry changed. Review and retry.")
            for row in rules:
                store.delete_rule(row["id"])
            for sub in subs:
                store.delete_sub(sub["endpoint"])
            if (
                store.rules()
                or store.subs()
                or any(v["notes"] or v["tags"] for v in store.collection_annotations().values())
            ):
                raise HTTPException(409, "Workspace changed. Review and retry.")
            result = {"cleared": True}
        outcome = "completed"
        return result
    finally:
        log.info("privacy", extra={"operation": body.action, "outcome": outcome})
