"""Descriptive evidence statistics. Replay and forward paper remain separate."""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field

from ..feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from ..store import Bars, CandleStore
from ..timeframes import Timeframe
from .edge import MIN_FORWARD
from .enrichment import KeyLevelRate, MarketSnapshot, btc_history, btc_regime, key_level_rate, market_snapshot
from .paper import DRIFT_MIN_TRADES, paper_report
from .stats import MIN_SAMPLES, wilson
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
    mean_r_95: tuple[float, float] | None = None
    win_rate: float | None = None
    win_95: tuple[float, float] | None = None
    profit_factor: float | None = None
    sample_size: Literal["insufficient", "low", "adequate", "strong"] = "insufficient"
    drawdown_r: float | None = None
    volatility_r: float | None = None
    annualized_daily_volatility_r: float | None = None
    sharpe: float | None = None
    sharpe_95: tuple[float, float] | None = None
    exposure_fraction: float | None = None
    average_holding_hours: float | None = None
    mean_cost_r: float | None = None
    equity_r: list[float] = Field(default_factory=list)
    r_histogram: dict[str, int] = Field(default_factory=dict)
    regime_coverage: RegimeCoverage = Field(default_factory=RegimeCoverage)
    regime_days: RegimeCoverage = Field(default_factory=RegimeCoverage)
    target1: KeyLevelRate = Field(default_factory=KeyLevelRate)
    stop: KeyLevelRate = Field(default_factory=KeyLevelRate)


class ReplayProvenance(BaseModel):
    source: Literal["Replayed"] = "Replayed"
    venue_data: str = "Binance verified archive"
    fingerprint: str
    code_commit: str
    data_sha256: str
    archive_receipt_sha256: str
    first_ms: int
    last_ms: int
    fee_bps: float
    slippage_bps: float


class DailyRisk(BaseModel):
    calendar_days: int
    n: int
    trades: int | None = None
    exposure: float | None = None
    drawdown: float | None = None
    drawdown_95: tuple[float, float] | None = None
    annualized_vol: float | None = None
    annualized_vol_95: tuple[float, float] | None = None
    sharpe: float | None = None
    sharpe_95: tuple[float, float] | None = None
    delta_sharpe_95: tuple[float, float] | None = None
    delta_bps_per_day_95: tuple[float, float] | None = None


class WindowStudy(BaseModel):
    start_ms: int
    end_ms: int
    benchmark_code_commit: str
    benchmark_source_sha256: str
    daily_receipt_sha256: str
    primary_receipt_sha256: str
    comparisons: dict[str, dict[str, DailyRisk]]


class PooledScope(BaseModel):
    markets: int
    expected_markets: int
    block_days: int
    calendar_blocks: int
    start_ms: int
    end_ms: int
    stress: dict[str, DailyRisk]


class EvidenceOverview(BaseModel):
    venue: str
    symbol: str
    timeframe: str
    replay_id: str | None
    replay_cutoff_ms: int = PRE_HOLDOUT_END_MS
    min_sharpe_trades: int = MIN_SAMPLES
    replay: EvidenceSeries
    paper: EvidenceSeries
    replay_provenance: ReplayProvenance | None = None
    stress: dict[str, EvidenceSeries] = Field(default_factory=dict)
    window_study: WindowStudy | None = None
    tracking: PaperTracking
    market_state: MarketSnapshot | None = None


class PaperTracking(BaseModel):
    enabled: bool = False
    started_at: int | None = None
    elapsed_ms: int | None = None
    last_kind: Literal["live", "catch_up"] | None = None
    missed_bars: int = 0
    catch_up_rows: int = 0
    estimated_remaining_ms: int | None = None
    forward_target: int = MIN_FORWARD
    drift_status: Literal["needs_reference", "needs_live_trades", "within_reference", "outside_reference"] = (
        "needs_reference"
    )
    drift_min_trades: int = DRIFT_MIN_TRADES
    comparable_resolved: int = 0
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
    regime_days = RegimeCoverage()
    day = Timeframe.D1.ms
    if first is not None and last is not None:
        for start in range(first - first % day, last, day):
            label = btc_regime(reference, max(first, start)) if reference is not None else "unknown"
            setattr(regime_days, label, getattr(regime_days, label) + 1)
    series = EvidenceSeries(
        resolved=len(resolved),
        open=sum(row["exit_ts"] is None for row in rows),
        first_ms=first,
        last_ms=last,
        decisions=decisions,
        exposure_fraction=_exposure(rows, first, last),
        regime_coverage=regimes,
        regime_days=regime_days,
        target1=key_level_rate(resolved, "target1", "tp"),
        stop=key_level_rate(resolved, "stop", "sl"),
    )
    if len(resolved) < MIN_SAMPLES:
        return series
    series.sample_size = "strong" if len(resolved) >= 300 else "adequate" if len(resolved) >= 100 else "low"
    values = np.array([row["net_r"] for row in resolved], dtype=float)
    curve = np.r_[0.0, values.cumsum()]
    series.equity_r = curve[np.linspace(0, len(curve) - 1, min(300, len(curve)), dtype=int)].tolist()
    series.r_histogram = dict(
        zip(
            ("below -2", "-2 to -1", "-1 to 0", "0 to 1", "1 to 2", "2 and above"),
            np.histogram(values, [-np.inf, -2, -1, 0, 1, 2, np.inf])[0].tolist(),
            strict=True,
        )
    )
    series.mean_r = float(values.mean())
    series.drawdown_r = float((np.maximum.accumulate(curve) - curve).max())
    wins = int(np.count_nonzero(values > 0))
    series.win_rate, series.win_95 = wins / len(values), wilson(wins, len(values))
    losses = float(-values[values < 0].sum())
    series.profit_factor = float(values[values > 0].sum()) / losses if losses > 0 else None
    series.average_holding_hours = (
        float(np.mean([max(0, row["exit_ts"] - row["created_at"]) for row in resolved])) / 3_600_000
    )
    if all(row.get("cost_r") is not None for row in resolved):
        series.mean_cost_r = float(np.mean([row["cost_r"] for row in resolved]))
    if first is not None and last is not None and last // day > first // day:
        daily = np.zeros(last // day - first // day + 1)
        for row in resolved:
            bucket = row["exit_ts"] // day - first // day
            if 0 <= bucket < len(daily):
                daily[bucket] += row["net_r"]
        series.annualized_daily_volatility_r = float(daily.std(ddof=1) * np.sqrt(365))
    series.volatility_r = float(values.std(ddof=1))
    if series.volatility_r > 0:
        series.sharpe = series.mean_r / series.volatility_r
    # Circular blocks preserve short runs of correlated, consecutive trades.
    rng = np.random.default_rng(104729)
    offsets = np.arange(5)
    ratios: list[float] = []
    means: list[float] = []
    for _ in range(10):
        starts = rng.integers(0, len(values), size=(100, (len(values) + 4) // 5, 1))
        sample = values[((starts + offsets) % len(values)).reshape(100, -1)[:, : len(values)]]
        mean = sample.mean(axis=1)
        means.extend(mean.tolist())
        std = sample.std(axis=1, ddof=1)
        good = std > 0
        ratios.extend((mean[good] / std[good]).tolist())
    lo, hi = np.percentile(means, [2.5, 97.5])
    series.mean_r_95 = float(lo), float(hi)
    if ratios:
        lo, hi = np.percentile(ratios, [2.5, 97.5])
        series.sharpe_95 = float(lo), float(hi)
    return series


def evidence_overview(
    store: LedgerStore, cache: CandleStore, venue: str, symbol: str, timeframe: str, now: int
) -> EvidenceOverview:
    run = store.pre_holdout_run(venue, symbol, timeframe, PRE_HOLDOUT_END_MS)
    replay = EvidenceSeries(resolved=0)
    provenance = None
    stress = {}
    study = None
    if run:
        summary = run["summary"]
        study = summary.get("window_study")
        selected = study["full_stress"] if study else summary["stress"]
        stress = {key: EvidenceSeries.model_validate(value) for key, value in selected.items()}
        replay = stress["1x"]
        meta = summary["provenance"]
        provenance = ReplayProvenance(
            fingerprint=run["fingerprint"],
            code_commit=meta["code_commit"],
            data_sha256=meta["data_sha256"],
            archive_receipt_sha256=meta["archive_receipt_sha256"],
            first_ms=study["start_ms"] if study else run["split_ts"],
            last_ms=study["end_ms"] if study else run["last_ts"],
            fee_bps=run["fee_bps"],
            slippage_bps=run["slippage_bps"],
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
    tracking = paper_tracking(store, (venue, symbol, timeframe), now)
    if tracking.elapsed_ms and paper.resolved:
        tracking.estimated_remaining_ms = int(
            tracking.elapsed_ms * max(tracking.forward_target - paper.resolved, 0) / paper.resolved
        )
    if run:
        matched = [p for p in positions if p["replay_id"] == run["id"]]
        comparison = paper_report(matched, run) if run["summary"].get("out") else None
        if comparison:
            tracking.comparable_resolved = comparison["resolved"]
            if comparison["reference"]:
                if comparison["resolved"] < tracking.drift_min_trades:
                    tracking.drift_status = "needs_live_trades"
                else:
                    tracking.drift_status = "outside_reference" if comparison["drift"] else "within_reference"
    return EvidenceOverview(
        venue=venue,
        symbol=symbol,
        timeframe=timeframe,
        replay_id=run["id"] if run else None,
        replay=replay,
        paper=paper,
        replay_provenance=provenance,
        stress=stress,
        window_study=WindowStudy.model_validate(study) if study else None,
        tracking=tracking,
        market_state=snapshot,
    )
