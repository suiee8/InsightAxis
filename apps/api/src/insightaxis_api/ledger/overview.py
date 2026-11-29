"""Descriptive evidence statistics. Replay and forward paper remain separate."""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field

from ..feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from ..store import Bars, CandleStore
from ..timeframes import Timeframe
from .enrichment import KeyLevelRate, MarketSnapshot, btc_history, btc_regime, key_level_rate, market_snapshot
from .stats import MIN_SAMPLES
from .store import LedgerStore


class RegimeCoverage(BaseModel):
    bull: int = 0
    bear: int = 0
    sideways: int = 0
    unknown: int = 0


class EvidenceSeries(BaseModel):
    resolved: int
    open: int = 0
    decisions: int = 0
    first_ms: int | None = None
    last_ms: int | None = None
    mean_r: float | None = None
    drawdown_r: float | None = None
    volatility_r: float | None = None
    sharpe: float | None = None
    sharpe_95: tuple[float, float] | None = None
    exposure_fraction: float | None = None
    regime_coverage: RegimeCoverage = Field(default_factory=RegimeCoverage)
    target1: KeyLevelRate = Field(default_factory=KeyLevelRate)
    stop: KeyLevelRate = Field(default_factory=KeyLevelRate)


class EvidenceOverview(BaseModel):
    venue: str
    symbol: str
    timeframe: str
    replay_id: str | None
    replay_cutoff_ms: int = PRE_HOLDOUT_END_MS
    min_sharpe_trades: int = MIN_SAMPLES
    replay: EvidenceSeries
    paper: EvidenceSeries
    tracking: PaperTracking
    market_state: MarketSnapshot | None = None


class PaperTracking(BaseModel):
    enabled: bool = False
    started_at: int | None = None
    elapsed_ms: int | None = None
    last_kind: Literal["live", "catch_up"] | None = None
    missed_bars: int = 0
    last_error: str | None = None
    last_verdict_id: str | None = None


def paper_tracking(store: LedgerStore, market: tuple[str, str, str], now: int) -> PaperTracking:
    watch = store.paper_watch(market)
    if not watch:
        return PaperTracking()
    return PaperTracking(**watch, elapsed_ms=max(0, now - watch["started_at"]) if watch["enabled"] else None)


def _exposure(rows: list[dict[str, Any]], first: int | None, last: int | None) -> float | None:
    if first is None or last is None or last <= first:
        return None
    cursor = first
    total = 0
    for row in sorted(rows, key=lambda row: row["created_at"]):
        start = max(first, row["created_at"], cursor)
        end = min(last, row["exit_ts"] if row["exit_ts"] is not None else last)
        if end > start:
            total += end - start
            cursor = end
    return total / (last - first)


def summarize_evidence(
    rows: list[dict[str, Any]],
    first: int | None,
    last: int | None,
    *,
    decisions: int = 0,
    reference: Bars | None = None,
) -> EvidenceSeries:
    resolved = sorted(
        (row for row in rows if row["net_r"] is not None and np.isfinite(row["net_r"])),
        key=lambda row: (row["exit_ts"], row["created_at"]),
    )
    regimes = RegimeCoverage()
    for row in resolved:
        category = btc_regime(reference, row["created_at"]) if reference is not None else "unknown"
        setattr(regimes, category, getattr(regimes, category) + 1)
    series = EvidenceSeries(
        resolved=len(resolved),
        open=sum(row["exit_ts"] is None for row in rows),
        first_ms=first,
        last_ms=last,
        decisions=decisions,
        exposure_fraction=_exposure(rows, first, last),
        regime_coverage=regimes,
        target1=key_level_rate(resolved, "target1", "tp"),
        stop=key_level_rate(resolved, "stop", "sl"),
    )
    if not resolved:
        return series
    values = np.array([row["net_r"] for row in resolved], dtype=float)
    curve = np.r_[0.0, values.cumsum()]
    series.mean_r = float(values.mean())
    series.drawdown_r = float((np.maximum.accumulate(curve) - curve).max())
    if len(values) < 2:
        return series
    series.volatility_r = float(values.std(ddof=1))
    if len(values) >= MIN_SAMPLES and series.volatility_r > 0:
        series.sharpe = series.mean_r / series.volatility_r
        # Circular blocks preserve short runs of correlated, consecutive trades.
        rng = np.random.default_rng(104729)
        offsets = np.arange(5)
        ratios: list[float] = []
        for _ in range(10):
            starts = rng.integers(0, len(values), size=(100, (len(values) + 4) // 5, 1))
            sample = values[((starts + offsets) % len(values)).reshape(100, -1)[:, : len(values)]]
            std = sample.std(axis=1, ddof=1)
            good = std > 0
            ratios.extend((sample[good].mean(axis=1) / std[good]).tolist())
        if ratios:
            lo, hi = np.percentile(ratios, [2.5, 97.5])
            series.sharpe_95 = float(lo), float(hi)
    return series


def evidence_overview(
    store: LedgerStore, cache: CandleStore, venue: str, symbol: str, timeframe: str, now: int
) -> EvidenceOverview:
    run = store.pre_holdout_run(venue, symbol, timeframe, PRE_HOLDOUT_END_MS)
    replay = EvidenceSeries(resolved=0)
    if run:
        rows = [
            row | {"net_r": row["r"]}
            for row in store.run_trades(run["id"], limit=400)
            if row["segment"] == "out"
        ]
        replay = summarize_evidence(
            rows,
            run["split_ts"],
            run["last_ts"],
            decisions=run["summary"]["out"]["decisions"].get("decisions", 0),
            reference=btc_history(cache, run["split_ts"], run["last_ts"], pre_holdout=True),
        )
    positions = [
        p
        for p in store.evidence_paper_positions(venue, symbol, timeframe)
        if p["created_at"] >= HOLDOUT_END_MS
    ]
    first_paper = min((p["created_at"] for p in positions), default=None)
    snapshot = market_snapshot(cache, venue, symbol, Timeframe(timeframe), now)
    first_reference = min(
        p for p in (first_paper, snapshot.closed_at if snapshot else None, now) if p is not None
    )
    live_reference = btc_history(cache, first_reference, now, pre_holdout=False)
    if snapshot:
        snapshot.btc_regime = btc_regime(live_reference, snapshot.closed_at)
    paper = summarize_evidence(positions, first_paper, now if positions else None, reference=live_reference)
    return EvidenceOverview(
        venue=venue,
        symbol=symbol,
        timeframe=timeframe,
        replay_id=run["id"] if run else None,
        replay=replay,
        paper=paper,
        tracking=paper_tracking(store, (venue, symbol, timeframe), now),
        market_state=snapshot,
    )
