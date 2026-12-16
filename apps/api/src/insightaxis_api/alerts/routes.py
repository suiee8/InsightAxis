"""Alert rules, the in-app feed, push subscriptions and delivery.

Rules and fired alerts live here. The conditions are evaluated by the web server (it holds the indicator, pattern
and Elliott Wave engines): it reads the enabled rules, evaluates them against fresh data, saves each rule's new
``state`` and posts an event when one fires.
"""

from __future__ import annotations

import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..ai.routes import Guard
from ..market_scope import require_active_market
from ..models import Symbol, Venue
from ..security import require_token
from ..timeframes import Timeframe
from .push import endpoint_allowed

router = APIRouter(prefix="/api/v1/alerts", dependencies=[Depends(require_token)])

Kind = Literal["price", "indicator_cross", "pattern", "wave_invalidation", "verdict_change"]


class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)
    label: str = Field(default="", max_length=80)
    kind: Kind
    venue: Venue
    symbol: Symbol
    timeframe: Timeframe = Field(strict=False)
    params: dict[str, Any] = Field(default_factory=dict)
    repeat: Literal["once", "every"] = "once"

    @model_validator(mode="after")
    def _params(self) -> RuleIn:
        self.params = check_params(self.kind, self.params)
        return self


def _num(p: dict[str, Any], k: str, lo: float, hi: float, default: float | None = None) -> float:
    v = p.get(k, default)
    if isinstance(v, bool) or not isinstance(v, int | float) or not (lo <= v <= hi):
        raise ValueError(f"{k} must be a number between {lo:g} and {hi:g}")
    return float(v)


def check_params(kind: str, p: dict[str, Any]) -> dict[str, Any]:
    """Whitelists and validates the parameters of each kind. Unknown keys are refused."""
    allowed: dict[str, set[str]] = {
        "price": {"op", "level"},
        "indicator_cross": {"indicator", "direction", "level", "period", "fast", "slow"},
        "pattern": {"layers", "dir"},
        "wave_invalidation": {"degree"},
        "verdict_change": set(),
    }
    extra = set(p) - allowed[kind]
    if extra:
        raise ValueError(f"unknown parameters {sorted(extra)} for {kind}")
    if kind == "price":
        if p.get("op") not in ("above", "below"):
            raise ValueError("op must be above or below")
        return {"op": p["op"], "level": _num(p, "level", 1e-12, 1e12)}
    if kind == "indicator_cross":
        ind, direction = p.get("indicator"), p.get("direction")
        if ind not in ("rsi", "macd", "ma") or direction not in ("up", "down"):
            raise ValueError("indicator must be rsi, macd or ma and direction up or down")
        if ind == "rsi":
            return {
                "indicator": ind,
                "direction": direction,
                "period": int(_num(p, "period", 2, 100, 14)),
                "level": _num(p, "level", 1, 99, 70 if direction == "up" else 30),
            }
        if ind == "ma":
            fast, slow = int(_num(p, "fast", 2, 200, 9)), int(_num(p, "slow", 3, 400, 21))
            if fast >= slow:
                raise ValueError("fast must be smaller than slow")
            return {"indicator": ind, "direction": direction, "fast": fast, "slow": slow}
        return {"indicator": ind, "direction": direction}
    if kind == "pattern":
        layers = p.get("layers", ["candle", "chart", "structure", "sweep"])
        if (
            not isinstance(layers, list)
            or not layers
            or not set(layers) <= {"candle", "chart", "structure", "sweep"}
        ):
            raise ValueError("layers must be a non-empty list of candle, chart, structure, sweep")
        if p.get("dir", "any") not in ("any", "bull", "bear"):
            raise ValueError("dir must be any, bull or bear")
        return {"layers": sorted(set(layers)), "dir": p.get("dir", "any")}
    if kind == "wave_invalidation":
        if p.get("degree", "intermediate") not in ("minor", "intermediate", "major"):
            raise ValueError("degree must be minor, intermediate or major")
        return {"degree": p.get("degree", "intermediate")}
    return {}


class RulePatch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)
    label: str | None = Field(default=None, max_length=80)
    enabled: bool | None = None
    repeat: Literal["once", "every"] | None = None


class StateIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)
    state: dict[str, Any]


class FiredIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)
    rule_id: str = Field(max_length=32)
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(max_length=500)
    price: float | None = None
    state: dict[str, Any] | None = None


class SubIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_max_length=100000)
    endpoint: str = Field(max_length=1000)
    expirationTime: int | None = Field(None,ge=0)
    keys: dict[str, str]


def _rule_out(r: dict[str, Any]) -> dict[str, Any]:
    return r


@router.get("/status")
async def status(request: Request) -> dict[str, Any]:
    n = request.app.state.notifier
    return {
        "telegram_configured": n.telegram_configured,
        "push_subscriptions": len(request.app.state.ledger.store.subs()),
        "vapid_public_key": n.vapid.public_key,
        "rules": len(request.app.state.ledger.store.rules()),
    }


@router.get("/rules")
async def rules(request: Request, enabled: bool = False) -> dict[str, Any]:
    return {"rules": [_rule_out(r) for r in request.app.state.ledger.store.rules(enabled_only=enabled)]}


@router.post("/rules", status_code=201, dependencies=[Guard])
async def create_rule(body: RuleIn, request: Request) -> dict[str, Any]:
    require_active_market(body.venue, body.symbol)
    d = body.model_dump()
    d["label"] = d["label"] or f"{body.kind.replace('_', ' ')} {body.symbol}"
    try:
        return _rule_out(request.app.state.ledger.store.add_rule(d))
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.patch("/rules/{rid}", dependencies=[Guard])
async def patch_rule(rid: str, body: RulePatch, request: Request) -> dict[str, Any]:
    st = request.app.state.ledger.store
    ch = body.model_dump(exclude_unset=True, exclude_none=True)
    if ch.get("enabled") is True:
        rule = st.get_rule(rid)
        if rule is not None:
            require_active_market(rule["venue"], rule["symbol"])
        ch["state"] = {}  # a re-enabled rule starts from a fresh baseline
    if not st.update_rule(rid, **ch):
        raise HTTPException(404, "unknown rule")
    return _rule_out(st.get_rule(rid) or {})


@router.delete("/rules/{rid}", status_code=204, dependencies=[Guard])
async def delete_rule(rid: str, request: Request) -> None:
    if not request.app.state.ledger.store.delete_rule(rid):
        raise HTTPException(404, "unknown rule")


@router.put("/rules/{rid}/state", dependencies=[Guard])
async def put_state(rid: str, body: StateIn, request: Request) -> dict[str, bool]:
    from .. import wire_json

    if len(wire_json.dumps(body.state)) > 20_000:
        raise HTTPException(413, "state too large")
    if not request.app.state.ledger.store.update_rule(rid, state=body.state):
        raise HTTPException(404, "unknown rule")
    return {"ok": True}


@router.post("/fired", dependencies=[Guard])
async def fired(body: FiredIn, request: Request) -> dict[str, Any]:
    """The evaluator reports that a rule fired. Stores the event, updates the rule, delivers to every channel."""
    st = request.app.state.ledger.store
    rule = st.get_rule(body.rule_id)
    if rule is None:
        raise HTTPException(404, "unknown rule")
    require_active_market(rule["venue"], rule["symbol"])
    now = int(time.time() * 1000)
    event = {
        "rule_id": rule["id"],
        "at": now,
        "kind": rule["kind"],
        "symbol": rule["symbol"],
        "venue": rule["venue"],
        "timeframe": rule["timeframe"],
        "title": body.title,
        "body": body.body,
        "price": body.price,
    }
    eid = st.add_event(event)
    ch: dict[str, Any] = {"last_fired_at": now, "fired_count": rule["fired_count"] + 1}
    if rule["repeat"] == "once":
        ch["enabled"] = False
    if body.state is not None:
        ch["state"] = body.state
    st.update_rule(rule["id"], **ch)
    delivered = await request.app.state.notifier.notify({**event, "id": eid})
    st.set_delivered(eid, delivered)
    return {"id": eid, "delivered": delivered}


@router.post("/test", dependencies=[Guard])
async def send_test(request: Request) -> dict[str, Any]:
    """A test notification to every channel, so setup can be checked without waiting for a market move."""
    event = {
        "symbol": "TEST",
        "venue": "insightaxis",
        "timeframe": "-",
        "title": "InsightAxis test alert",
        "body": "If you can read this, this channel works.",
        "id": None,
    }
    return {"delivered": await request.app.state.notifier.notify(event)}


@router.get("/events")
async def events(
    request: Request, after: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> dict[str, Any]:
    return {"events": request.app.state.ledger.store.events(after, limit)}


@router.post("/push/subscribe", status_code=201, dependencies=[Guard])
async def subscribe(body: SubIn, request: Request) -> dict[str, str]:
    n = request.app.state.notifier
    if not endpoint_allowed(body.endpoint, n.extra_hosts):
        raise HTTPException(422, "this push endpoint is not a known browser push service")
    p256dh, auth = body.keys.get("p256dh", ""), body.keys.get("auth", "")
    if not p256dh or not auth:
        raise HTTPException(422, "keys.p256dh and keys.auth are required")
    from .push import encrypt

    try:
        encrypt(b"x", p256dh, auth)  # rejects malformed keys now instead of at delivery time
        return {"id": request.app.state.ledger.store.add_sub(body.endpoint, p256dh, auth)}
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.post("/push/unsubscribe", dependencies=[Guard])
async def unsubscribe(body: SubIn, request: Request) -> dict[str, bool]:
    return {"removed": request.app.state.ledger.store.delete_sub(body.endpoint)}
