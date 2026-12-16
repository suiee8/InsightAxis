"""Settle paper-only outcomes independently of the original study."""

import asyncio
import logging
import time

import numpy as np

from ..feed_integrity import valid_ohlcv
from ..history import HistoryService
from ..timeframes import Timeframe
from .dossiers import outcome as trade_outcome
from .quant_scoring import fit_ready
from .quant_studies import QuantStudies
from .resolve import HORIZON_BARS, Resolution
from .shadow_policy import observe

log = logging.getLogger(__name__)
CASH = {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0}


async def resolve(history: HistoryService, row: dict, now: int) -> dict | None:
    candle = Timeframe(row["timeframe"])
    seen_at = row["captured_at"]
    start = (seen_at // candle.ms + 1) * candle.ms
    end = start + HORIZON_BARS * candle.ms
    symbol = row["symbol"]
    data = row["data"]
    if not data["champion"]:
        return {"champion": CASH, "candidates": [], "cash": CASH}
    result = await history.get("binance", symbol, candle, limit=HORIZON_BARS, since=start, end=end - candle.ms)
    bars = result.bars
    if result.stale or not np.array_equal(bars.ts, np.arange(start, end, candle.ms)) or not valid_ohlcv(bars):
        return None
    funding = []
    if ":" in symbol:
        funding = await history.providers["binance"].paper_funding(symbol, start, end)
        if funding is None and now < end + 12 * Timeframe.H1.ms:
            return None
    arms = []
    for plan in [data["champion"], *data["candidates"]]:
        arm = observe(plan, bars, start, funding=funding, timeframe=candle)
        if arm and arm["acted"]:
            res = Resolution(arm["exit"], arm["exit_price"], arm["exit_at"] - candle.ms, arm["gross_r"],
                             arm["ambiguous"], arm["bars_held"])
            path = trade_outcome(plan | {"entry": arm["entry"], "created_at": start}, bars, res, candle.ms)
            arm.update(mfe_r=path["mfe_r"], mae_r=path["mae_r"], exit_reason=path["exit_reason"])
        arms.append(arm)
    if any(arm is None for arm in arms):
        return None
    return {"champion": arms[0], "candidates": arms[1:], "cash": CASH,
            "challenger": arms[data["candidates"].index(data["assessment"]["plan"]) + 1]
            if data["assessment"]["status"] == "paper" else CASH}


async def run_quant(studies: QuantStudies, history: HistoryService, *, fit_slot: asyncio.Lock | None = None) -> None:
    next_fit = 0
    while True:
        now = int(time.time() * 1000)
        try:
            for row in await asyncio.to_thread(studies.due, now):
                try:
                    outcome = await resolve(history, row, now)
                except Exception as exc:
                    log.warning("quant settlement deferred (%s)", type(exc).__name__)
                    outcome = None
                await asyncio.to_thread(studies.settle, row, int(time.time() * 1000), outcome)
            if now >= next_fit and now % Timeframe.M15.ms > 600_000:
                next_fit = now + 900_000
                async with fit_slot or asyncio.Lock():
                    await asyncio.to_thread(fit_ready, studies, now)
        except Exception as exc:
            log.warning("quant paper cycle deferred (%s)", type(exc).__name__)
        await asyncio.sleep(30)
