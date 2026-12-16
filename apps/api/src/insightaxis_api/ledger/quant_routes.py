"""Authenticated research capture and read-only chart evidence."""

import asyncio
import time
from datetime import UTC, date, datetime
from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from insightaxis_api import record_json

from ..ai.routes import Guard
from ..feed_integrity import HOLDOUT_END_MS, valid_ohlcv
from ..market_scope import require_active_market
from ..metals_session import CALENDAR, NY, underlying_off_hours
from ..security import require_token
from ..timeframes import Timeframe, last_closed_open
from . import automation, manual_perp, replay_support
from . import perp_models as perp
from .quant_research import research_summary
from .quant_studies import INTERVALS, MAX_LOCAL_BYTES

router = APIRouter(prefix="/api/v1/learning/quant", dependencies=[Depends(require_token)])
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


LIVE_CALENDAR = "dukascopy-ny-opm-2027-v1"
# Observed US holidays (OPM) plus potential special sessions. Block uncertain
# openings for the full local date instead of projecting the ordinary weekday.
SPECIAL_SESSIONS = frozenset(date.fromisoformat(day) for day in (
    "2026-12-24", "2026-12-25", "2026-12-31",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
    "2027-06-18", "2027-07-02", "2027-07-05", "2027-09-06", "2027-10-11",
    "2027-11-11", "2027-11-25", "2027-11-26", "2027-12-23", "2027-12-24", "2027-12-31",
))


def live_session(symbol: str, now: int) -> tuple[bool | None, str]:
    # Keep the frozen historical calendar separate. Do not extrapolate past holiday coverage.
    utc = datetime.fromtimestamp(now / 1000, UTC)
    if not symbol.startswith(("XAU/", "XAG/")) or utc.date() <= date(2026, 12, 12):
        return underlying_off_hours(symbol, now), CALENDAR
    local = utc.astimezone(NY)
    day = local.weekday()
    if day == 5 or (day == 6 and local.hour < 18) or (day == 4 and local.hour >= 17) or local.hour == 17:
        return True, LIVE_CALENDAR
    if local.year > 2027 or local.date() in SPECIAL_SESSIONS:
        return None, LIVE_CALENDAR
    return False, LIVE_CALENDAR


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    side: Literal["long", "short"]
    entry: float = Field(gt=0)
    stop: float = Field(gt=0)
    target1: float = Field(gt=0)
    rr1: float = Field(gt=0)
    invalidation: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def check_geometry(self):
        if not (
            self.stop < self.entry < self.target1
            if self.side == "long"
            else self.target1 < self.entry < self.stop
        ):
            raise ValueError("Entry must lie between stop and target.")
        return self


class Capture(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    as_of: int = Field(ge=HOLDOUT_END_MS)
    first_at: int = Field(ge=HOLDOUT_END_MS)
    packet_hash: Digest
    inputs_hashes: list[Digest] = Field(max_length=12)
    confidence: float = Field(ge=0, le=1)
    volatility: float | None = Field(ge=0, le=1)
    trend: Literal[-1, 0, 1]
    market_return: float
    volume_ratio: float = Field(ge=0, le=20.000001)
    champion: Candidate | None
    candidates: list[Candidate] = Field(max_length=6)
    context: dict[str, float | str | None] = Field(max_length=12)

    @model_validator(mode="after")
    def check_capture(self):
        for key in ("atr", "entry_edge", "fib", "funding_pct", "taker_imbalance"):
            if isinstance(self.context.get(key), str):
                raise ValueError("Numeric market context required.")
        if self.first_at > self.as_of or (self.candidates and (not self.champion or self.volatility is None)):
            raise ValueError("Invalid capture window or missing reference plan.")
        if self.champion and any(
            (candidate.entry, candidate.side) != (self.champion.entry, self.champion.side)
            for candidate in self.candidates
        ):
            raise ValueError("Paper setup must keep the reference entry and side.")
        return self


class Claim(BaseModel, extra="forbid", strict=True, allow_inf_nan=False):
    engine: str = Field(pattern=r"^[0-9a-f]{16}$")


class Finish(BaseModel, extra="forbid", strict=True, allow_inf_nan=False):
    lease: str = Field(pattern=r"^[0-9a-f]{32}$")
    capture: Capture | None


@router.post("/claim", dependencies=[Guard])
def claim(body: Claim, request: Request) -> dict | None:
    settings = request.app.state.settings
    if not settings.learning_shadow_enabled or settings.app_mode == "demo":
        return None
    return request.app.state.quant.claim(body.engine, int(time.time() * 1000))


@router.post("/finish", dependencies=[Guard])
def finish(body: Finish, request: Request) -> dict:
    ok = request.app.state.quant.finish(
        body.lease, body.capture.model_dump() if body.capture else None, int(time.time() * 1000)
    )
    return {"recorded": ok}


@router.get("")
def summary(request: Request) -> dict:
    return {"studies": request.app.state.quant.summary()}


@router.get("/research")
def research(request: Request) -> dict:
    settings = request.app.state.settings
    root = settings.quant_research_dir or settings.data_dir / "quant-research"
    return research_summary(root)


@router.get("/assessment")
def assessment(
    request: Request,
    symbol: str,
    timeframe: Timeframe,
    as_of: Annotated[int, Query(ge=HOLDOUT_END_MS)],
    venue: str = "binance",
) -> dict:
    require_active_market(venue, symbol)
    if timeframe not in INTERVALS:
        return {"status": "timeframe_unavailable"}
    if as_of % timeframe.ms:
        raise HTTPException(422, "Assessment requires an exchange candle boundary.")
    return request.app.state.quant.assessment(symbol, timeframe, as_of)


def _scope(symbol: str, timeframe: Timeframe):
    if symbol not in perp.CONTRACTS or timeframe not in Timeframe:
        raise HTTPException(422, "Select a supported perpetual and interval.")


def _intervals(tf: Timeframe):
    return dict.fromkeys((tf, Timeframe.D1, Timeframe.H4, Timeframe.H1, Timeframe.M15, Timeframe.M5))


def _frame_window(tf: Timeframe, primary: Timeframe, now: int, settle_ms: int):
    end = last_closed_open(tf, now, settle_ms)
    limit = 1000 if tf in (primary, Timeframe.M5) else 300
    if tf == Timeframe.M5:
        # Keep the preceding close and all three complete UTC days even late in the day.
        day = Timeframe.D1.ms
        midnight = (end + tf.ms) // day * day
        limit = max(limit, 1 + (end + tf.ms - midnight + 3 * day) // tf.ms)
    return max(perp.EARLIEST, end - (limit - 1) * tf.ms), end, limit


def _decision_window(tf: Timeframe, primary: Timeframe, now: int, settle_ms: int):
    # Anchor every context series to the primary decision. A newer partial
    # context bar can neither leak into nor invalidate that decision.
    closed = last_closed_open(primary, now, settle_ms) + primary.ms
    return _frame_window(tf, primary, closed, 0)


@router.post("/warm", dependencies=[Guard])
async def warm(request: Request, symbol: str, timeframe: Timeframe):
    _scope(symbol, timeframe)
    state = request.app.state
    if state.settings.app_mode == "demo" or "binance" not in state.providers:
        raise HTTPException(503, "Live data unavailable.")
    now = int(time.time() * 1000)
    if not hasattr(state, "plan_context"):
        state.plan_context = {}
        state.plan_warm = {}
    key = (symbol, timeframe)
    prior = state.plan_warm.get(key, 0)
    settle = state.providers["binance"].settle_ms
    if now - prior < 30_000 and last_closed_open(timeframe, prior, settle) == last_closed_open(timeframe, now, settle):
        return {"status": "recent"}
    state.plan_warm[key] = now
    provider = state.providers["binance"]

    async def refresh(tf):
        since, end, limit = _decision_window(tf, timeframe, now, provider.settle_ms)
        if since <= end:
            await state.history.get("binance", symbol, tf, since=since, end=end, limit=limit)

    async def context():
        info = await provider.plan_context(symbol)
        if info:
            state.plan_context[symbol] = info

    results = await asyncio.gather(
        context(), *(refresh(tf) for tf in _intervals(timeframe)), return_exceptions=True
    )
    if any(isinstance(r, BaseException) for r in results):
        if state.plan_warm.get(key) == now:
            state.plan_warm.pop(key, None)
        return {"status": "partial"}
    return {"status": "ready"}


@router.get("/evidence")
async def evidence(request: Request, symbol: str, timeframe: Timeframe | None = None):
    from .phase25_status import snapshot

    _scope(symbol, timeframe or Timeframe.M5)
    settings = request.app.state.settings
    root = settings.quant_research_dir or settings.data_dir / "quant-research"
    return await asyncio.to_thread(snapshot, root, symbol, timeframe)


def automation_folder(settings):
    root=settings.quant_research_dir or settings.data_dir / "quant-research"
    return root / "phase28"


@router.get("/automation/{view}")
def automation_report(request: Request, view: Literal["health","coverage","summary","diagnostics"]):
    try:
        return automation.report(automation_folder(request.app.state.settings),view)
    except (OSError,KeyError,TypeError,ValueError) as exc:
        raise HTTPException(503,"Verified automation status unavailable.") from exc


@router.post("/automation/{command}", dependencies=[Guard])
def automation_action(request: Request,command:Literal["pause","resume","refresh"]):
    settings=request.app.state.settings
    if settings.app_mode!="local":
        raise HTTPException(403,"Local operator only.")
    return automation.control(automation_folder(settings),command)


@router.get("/frame")
async def frame(request: Request, symbol: str, timeframe: Timeframe):
    _scope(symbol, timeframe)
    state = request.app.state
    settings = state.settings
    if settings.app_mode == "demo" or "binance" not in state.providers:
        raise HTTPException(503, "Live data unavailable.")
    now = int(time.time() * 1000)
    series = {}
    for tf in _intervals(timeframe):
        start, end, limit = _decision_window(tf, timeframe, now, state.providers["binance"].settle_ms)
        if start > end:
            continue
        bars = await state.store.aread("binance", symbol, tf.value, start, end, limit)
        if (
            not len(bars)
            or bars.ts[-1] != end
            or not valid_ohlcv(bars)
            or any(bars.ts % tf.ms)
            or np.any(np.diff(bars.ts) != tf.ms)
        ):
            continue
        series[tf.value] = {k: getattr(bars, k).tolist() for k in ("ts", "o", "h", "l", "c", "v")} | {
            "bv": [float(x) if np.isfinite(x) else None for x in bars.buy_volume()],
            "is_closed": [True] * len(bars),
        }
    if timeframe.value not in series:
        raise HTTPException(503, "Closed candles are missing or stale. Refreshing the cache.")
    market = {}
    provider=state.providers["binance"]
    if hasattr(provider,"plan_market"):
        try:
            market=await asyncio.wait_for(provider.plan_market(symbol),timeout=4)
        except TimeoutError:
            pass
    info = getattr(state, "plan_context", {}).get(symbol, {})
    if not 0 <= now - info.get("observed", 0) <= 300_000:
        info = {}
    observed = int(time.time() * 1000)
    off_hours, calendar = live_session(symbol, observed)
    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "series": series,
        "development":automation.development(automation_folder(settings),symbol,timeframe.value,now),
        "market":market,
        "observed": observed,
        "context": info,
        "offHours": off_hours,
        "calendar": calendar,
        **await asyncio.to_thread(replay_support.status, symbol, timeframe.value),
    }


class JournalSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    id: Digest
    symbol: str
    timeframe: Timeframe
    captured: int
    body: dict


@router.post("/snapshot", dependencies=[Guard])
def save_snapshot(request: Request, row: JournalSnapshot):
    _scope(row.symbol, row.timeframe)
    now = int(time.time() * 1000)
    if not 0 <= now - row.captured < 60_000 or row.body.get("report") not in (None, perp.REPORT, replay_support.REPORT):
        raise HTTPException(422, "Snapshot expired or unknown.")
    tier=row.body.get("tier","No trade")
    best=row.body.get("best")
    if tier==manual_perp.DISCRETIONARY:
        if (not isinstance(best,dict) or best not in row.body.get("candidates",[])
                or best.get("reasons") or best.get("score") is not None or row.body.get("codes")
                or row.timeframe not in (Timeframe.H1,Timeframe.H4,Timeframe.D1)
                or (row.timeframe==Timeframe.H1 and row.symbol.startswith("XA"))):
            raise HTTPException(422,"Invalid discretionary tier")
    elif tier!="No trade" or best is not None:
        raise HTTPException(422,"No qualified policy in the current release.")
    if (
        row.body.get("chosen") is not None
        or row.body.get("verdict") != tier
        or row.body.get("symbol") != row.symbol
        or row.body.get("timeframe") != row.timeframe
        or row.body.get("id") != row.id
        or "chosen" not in row.body
    ):
        # No eligible trial in this frozen report. Reject even a forged positive score.
        raise HTTPException(422, "This model family has no eligible plans.")
    body = record_json.dumps(row.body)
    if len(body) > 131072:
        raise HTTPException(422, "Plan too large.")
    with request.app.state.quant.connect() as db:
        db.execute("DELETE FROM perp_journal WHERE tracked IS NULL AND captured<?", (now - 86400000,))
        if (
            db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0]
            >= MAX_LOCAL_BYTES
        ):
            raise HTTPException(507, "Journal storage budget reached.")
        db.execute(
            "INSERT OR IGNORE INTO perp_journal VALUES(?,?,?,?,?,NULL,NULL)",
            (row.id, row.symbol, row.timeframe, row.captured, body),
        )
        if "tier" in row.body:
            db.execute("INSERT OR IGNORE INTO plan_observations VALUES (?,?,?,?,?,?)",
                       (row.id,row.symbol,row.timeframe,row.captured,tier,row.body["hash"]))
    return {"id": row.id}


@router.post("/track/{receipt}", dependencies=[Guard])
def track(request: Request, receipt: Digest):
    now = int(time.time() * 1000)
    with request.app.state.quant.connect() as db:
        row = db.execute("SELECT * FROM perp_journal WHERE id=?", (receipt,)).fetchone()
        if not row:
            raise HTTPException(404, "Snapshot unavailable.")
        if row["tracked"] is None:
            if now - row["captured"] >= Timeframe(row["timeframe"]).ms:
                raise HTTPException(409, "Analyze a current candle before tracking.")
            outcome = None if record_json.loads(row["body"])["chosen"] else record_json.dumps({"status": "abstained"})
            db.execute(
                "UPDATE perp_journal SET tracked=?,outcome=? WHERE id=? AND tracked IS NULL",
                (now, outcome, receipt),
            )
    return {"id": receipt, "tracked": True}


@router.post("/manual/{receipt}/{candidate}", dependencies=[Guard])
def manual(request: Request, receipt: Digest, candidate: Digest):
    if request.app.state.settings.app_mode == "demo":
        raise HTTPException(403, "Paper tracking unavailable in demo.")
    return manual_perp.record(request.app.state.quant, receipt, candidate, int(time.time()*1000))


@router.get("/manual")
def manual_results(request: Request):
    return manual_perp.results(request.app.state.quant)


@router.get("/journal")
def journal(request: Request):
    with request.app.state.quant.connect() as db:
        return [
            {
                "id": row["id"],
                "symbol": row["symbol"],
                "timeframe": row["timeframe"],
                "tracked": row["tracked"],
                "decision": record_json.loads(row["body"])["verdict"],
                "outcome": record_json.loads(row["outcome"]) if row["outcome"] else None,
            }
            for row in db.execute(
                "SELECT * FROM perp_journal WHERE tracked IS NOT NULL ORDER BY tracked DESC LIMIT 50"
            )
        ]


@router.get("/adaptive")
def adaptive_report(request: Request, offset: int = Query(default=0, ge=0)):
    from .adaptive import report
    settings = request.app.state.settings
    return report(request.app.state.quant, offset) | {
        "enabled": settings.learning_shadow_enabled and settings.app_mode != "demo"
    }


@router.post("/adaptive/{action}", dependencies=[Guard])
def adaptive_control(request: Request, action: Literal["pause","resume","rollback","restore"]):
    from .adaptive import control
    if request.app.state.settings.app_mode == "demo":
        raise HTTPException(403, "Unavailable in demo mode.")
    control(request.app.state.quant, action)
    return {"ok": True}
