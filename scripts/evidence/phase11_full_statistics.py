"""Attach descriptive full-window and matched benchmark statistics to existing replay receipts."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
import talib
from insightaxis_api.evidence_archive import MARKETS, EvidenceArchive
from insightaxis_api.feed_integrity import PRE_HOLDOUT_END_MS
from insightaxis_api.ledger.overview import summarize_evidence
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.ledger.temporal_risk import BLOCK_DAYS, paired_risk, temporal_risk
from insightaxis_api.provenance import candles_sha256, code_commit
from insightaxis_api.timeframes import Timeframe
from simulation import (
    DAY,
    STEPS,
    CandleSeries,
    Costs,
    Plan,
    Position,
    Variant,
    benchmark_plans,
    gap_stop,
    intrabar_exit,
    returns_from_equity,
    simulate_sleeve,
)

TF = ("4h", "1d")


def candle_series(symbol, tf, bars):
    return CandleSeries(
        symbol,
        "um" if ":" in symbol else "spot",
        tf,
        bars.ts,
        bars.o,
        bars.h,
        bars.l,
        bars.c,
        bars.v,
        bars.buy_volume(),
    )


def benchmark_exposure(
    series: CandleSeries,
    costs: Costs,
    plans: dict[int, Plan],
    sells: set[int],
    *,
    buy_hold: bool,
) -> tuple[float, int]:
    """Bars with positive time in a position. Match the frozen simulator's open and stop ordering."""
    position = None
    occupied = closed = 0
    last = len(series.ts) - 1
    atr = (
        talib.ATR(series.h, series.low, series.c, timeperiod=14)
        if not buy_hold
        else None
    )
    for i, timestamp in enumerate(series.ts):
        can_enter = position is None
        opening = float(series.o[i])
        if position is not None and (
            gap_stop(position, opening) or i == last or timestamp in sells
        ):
            position = None
            closed += 1
        plan = (
            Plan(1, opening, 0, None) if buy_hold and i == 0 else plans.get(timestamp)
        )
        if can_enter and i != last and plan is not None and opening > plan.stop:
            position = Position(plan, 1, 0, costs.fill(opening, 1), 1, plan.stop, 1)
        if position is None:
            continue
        occupied += 1
        if intrabar_exit(position, series.h[i], series.low[i], costs.target_first):
            position = None
            closed += 1
        elif atr is not None and np.isfinite(atr[i]):
            position.stop = max(position.stop, float(series.c[i] - 3 * atr[i]))
    return occupied / len(series.ts), closed


def marked_engine(series: CandleSeries, trades: list[dict], costs: Costs) -> np.ndarray:
    """Daily equity from archived plan fills, repriced with the same Costs as B0 and B1."""
    bars_per_day = DAY // STEPS[series.timeframe]
    entries = {int(trade["created_at"]): trade for trade in trades}
    marked = np.ones(len(series.ts))
    cash = 1.0
    trade = None
    entry = quantity = 0.0
    direction = 1
    for i, (stamp, close) in enumerate(zip(series.ts, series.c, strict=True)):
        if stamp in entries:
            trade = entries[stamp]
            direction = 1 if trade["side"] == "long" else -1
            entry = costs.fill(trade["entry"], direction)
            quantity = cash / (entry * (1 + costs.fee))
            cash -= quantity * entry * costs.fee
        if trade is None:
            marked[i] = cash
        elif stamp == trade["exit_ts"]:
            exit_fill = costs.fill(trade["exit_price"], -direction)
            cash = max(
                0.0,
                cash
                + quantity * (direction * (exit_fill - entry) - exit_fill * costs.fee),
            )
            marked[i] = cash
            trade = None
        else:
            marked[i] = max(0.0, cash + quantity * direction * (close - entry))
    if trade is not None:
        raise ValueError("A resolved engine trade did not have a matching exit candle.")
    return returns_from_equity(marked[bars_per_day - 1 :: bars_per_day])


def scope_study(archive, store, run, reference, revision):
    symbol, tf = run["symbol"], run["timeframe"]
    primary, digest = archive.read("binance", symbol, Timeframe(tf), None)
    meta = run["summary"]["provenance"]
    if (
        digest != meta["archive_receipt_sha256"]
        or int(primary.ts[0]) != meta["resolution_first_ts"]
        or candles_sha256(primary) != meta["resolution_candles_sha256"]
    ):
        raise ValueError(f"{symbol} {tf}: study does not match the replay receipts")
    daily, daily_digest = (
        archive.read("binance", symbol, Timeframe.D1, None)
        if tf == "4h"
        else (primary, digest)
    )
    if tf == "4h" and daily_digest != meta["higher_receipts"]["1d"]:
        raise ValueError(
            f"{symbol} {tf}: daily receipt differs from the replay context"
        )
    start, end = int(primary.ts[0]), int(primary.ts[-1]) + Timeframe(tf).ms
    if start != daily.ts[0] or end != daily.ts[-1] + DAY or end >= PRE_HOLDOUT_END_MS:
        raise ValueError(
            f"{symbol} {tf}: daily and primary windows differ or cross the holdout"
        )
    trades = store.run_trades(run["id"], limit=20_000)
    b0_series = candle_series(symbol, "1d", daily)
    b1_series = candle_series(symbol, tf, primary)
    b1_id = f"B1-EMA-{tf}"
    b1_plans, b1_exits = benchmark_plans(b1_series, "ema")
    stress, comparisons, pnl = {}, {}, {}
    # Bar resolution cannot tell how much of an intrabar exit candle was spent in a position.
    exposed_bars = sum(
        (t["exit_ts"] - t["created_at"]) // STEPS[tf] + 1 for t in trades
    )
    at_bar_resolution = exposed_bars / len(primary.ts)
    for multiple in (1, 2, 3):
        label = f"{multiple}x"
        cost = Costs(multiple)
        rows = [
            t
            | {
                "net_r": t["r_gross"] - multiple * t["cost_r"],
                "cost_r": multiple * t["cost_r"],
            }
            for t in trades
        ]
        replay = summarize_evidence(
            rows, start, end, reference=reference, decisions=run["decisions"]
        )
        replay.exposure_fraction = at_bar_resolution
        stress[label] = replay.model_dump()
        engine_returns = marked_engine(b1_series, trades, cost)
        daily_r = np.zeros((end - start) // DAY)
        for row in rows:
            daily_r[(row["exit_ts"] - start) // DAY] += row["net_r"]
        pnl[label] = daily_r
        comparisons[label] = {
            "Engine": temporal_risk(engine_returns, percentage=True, n=len(trades))
            | {"exposure": replay.exposure_fraction, "trades": len(trades)}
        }
        for variant, inputs, plans, sells in (
            (Variant("B0-1d", "B0", "1d", "buy_hold"), b0_series, {}, set()),
            (Variant(b1_id, "B1", tf, "ema"), b1_series, b1_plans, b1_exits),
        ):
            zeros = np.zeros(len(inputs.ts))
            equity, closed, _ = simulate_sleeve(
                inputs, variant, plans, sells, (zeros, zeros), start, end, cost
            )
            returns = returns_from_equity(equity)
            exposure, exit_count = benchmark_exposure(
                inputs, cost, plans, sells, buy_hold=variant.family == "B0"
            )
            if exit_count != len(closed):
                raise ValueError(
                    f"{variant.id} exposure did not match the frozen simulator's exit count"
                )
            comparisons[label][variant.id] = (
                temporal_risk(returns, percentage=True, n=len(returns))
                | {"exposure": exposure, "trades": len(closed)}
                | paired_risk(engine_returns, returns, engine_trades=len(trades))
            )
    return {
        "start_ms": start,
        "end_ms": end,
        "benchmark_code_commit": revision,
        "benchmark_source_sha256": hashlib.sha256(
            Path(__file__).with_name("simulation.py").read_bytes()
        ).hexdigest(),
        "daily_receipt_sha256": daily_digest,
        "primary_receipt_sha256": digest,
        "full_stress": stress,
        "comparisons": comparisons,
    }, pnl


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--ledger", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=date(2025, 3, 1))
    args = parser.parse_args()
    archive = EvidenceArchive(args.archive, args.end)
    store = LedgerStore(args.ledger)
    revision = code_commit()
    if revision is None:
        parser.error("Set IA_CODE_COMMIT to the exact study source revision.")
    reference, _ = archive.read("binance", "BTC/USDT", Timeframe.D1, None)
    pools = defaultdict(list)
    studies = []
    for tf in TF:
        for symbol in MARKETS:
            run = store.pre_holdout_run("binance", symbol, tf, PRE_HOLDOUT_END_MS)
            if not run:
                continue
            study, pnl = scope_study(archive, store, run, reference, revision)
            store.save_window_study(run["id"], study)
            pools[tf].append((study, pnl))
            studies.append(
                {"symbol": symbol, "timeframe": tf, "run_id": run["id"]} | study
            )
            print(symbol, tf, study["full_stress"]["1x"]["resolved"], flush=True)
    pooled = {}
    for tf, scopes in pools.items():
        windows = {(s["start_ms"], s["end_ms"]) for s, _ in scopes}
        if len(windows) != 1:
            raise ValueError("Pooled scopes must all have the same UTC calendar.")
        start, end = windows.pop()
        series = {}
        for label in ("1x", "2x", "3x"):
            counts = sum(s["full_stress"][label]["resolved"] for s, _ in scopes)
            aligned = np.stack([pnl[label] for _, pnl in scopes], axis=1)
            series[label] = temporal_risk(
                aligned.mean(axis=1), percentage=False, n=counts
            )
        pooled[tf] = {
            "markets": len(scopes),
            "expected_markets": len(MARKETS),
            "block_days": BLOCK_DAYS,
            "calendar_blocks": (end - start) // DAY // BLOCK_DAYS,
            "start_ms": start,
            "end_ms": end,
            "stress": series,
        }
        if len(scopes) == len(MARKETS):
            store.save_replay_pool(tf, pooled[tf])
    args.report.write_text(
        json.dumps({"scopes": studies, "pooled": pooled}, allow_nan=False) + "\n"
    )
    store.close()
    return 0 if len(studies) == len(MARKETS) * len(TF) else 1


if __name__ == "__main__":
    raise SystemExit(main())
