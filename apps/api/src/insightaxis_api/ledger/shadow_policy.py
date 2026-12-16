"""Frozen, forward-only paper policies and inference shared by the research worker."""

from __future__ import annotations

import math
from collections.abc import Iterable
from statistics import NormalDist
from typing import Any

import numpy as np

from ..market_scope import MARKETS
from ..provenance import json_sha256
from ..store import Bars
from ..timeframes import Timeframe
from .dossiers import COST_MODEL
from .learning_calibration import BLOCK_DAYS, BOOTSTRAP_SEED, DAY_MS, REPLICATES
from .replay import cost_r
from .resolve import HORIZON_BARS, resolve_plan
from .temporal_risk import interval, return_drawdown

TF = Timeframe.H4
HORIZON = HORIZON_BARS * TF.ms
ADMISSION_MS = 10 * 60_000
MIN_COVERAGE = 30
STUDY = {
    "version": 2, "timeframe": TF.value, "horizon_bars": HORIZON_BARS,
    "markets": [market["symbol"] for market in MARKETS], "close_admission_ms": ADMISSION_MS,
    "entry": "first closed-candle open strictly after decision; revalidate levels at the fill",
    "exit": "stop first; gap through stop; close invalidation; expiry",
    "independence": "disjoint full forward horizons per market, ordered by decision time",
    "funding": "funding processes before fills at a bar boundary; require comparable outcomes on each perpetual",
    "cost": COST_MODEL, "maximum_cost_share_of_target_r": 0.25,
    "challenger": "veto opposing chart trend or fees and slippage above 25% of target R",
    "block_days": BLOCK_DAYS, "replicates": REPLICATES, "seed": BOOTSTRAP_SEED,
    "promotion": {"minimum_acted": 100, "minimum_each_market": MIN_COVERAGE, "markets_with_gain": 3,
                  "minimum_perp_funding_coverage": 0.8,
                  "minimum_dsr": 0.95, "risk_fraction": 0.005, "approval_max_age_days": 7},
    "drift": {"cohort_size": 30, "cusum_slack_sigma": 0.5, "cusum_alert_sigma": 5,
              "psi_alert": 0.25, "feature_bins": [0.2, 0.4, 0.6, 0.8], "missing_share": 0.2},
}
STUDY_HASH = json_sha256(STUDY)


def policies(engine: str, calibration: dict[str, Any] | None = None) -> dict[str, str]:
    return {"champion": json_sha256([STUDY_HASH, engine, "champion"]),
            "challenger": json_sha256([STUDY_HASH, engine, "challenger", calibration] if calibration
                                      else [STUDY_HASH, engine, "challenger"])}


def compare_plans(plan: dict[str, Any] | None, features: dict[str, Any]) -> dict[str, Any]:
    if not plan:
        return {"champion": None, "challenger": None, "reason": "no_engine_plan"}
    entry, target = plan["entry"], plan["target1"]
    ratio = (COST_MODEL["fee_bps_per_side"] + COST_MODEL["slippage_bps_per_side"]) / 10_000
    cost_share = (entry + target) * ratio / abs(target - entry)
    reason = None
    if cost_share > STUDY["maximum_cost_share_of_target_r"]:
        reason = "cost_share"
    elif features.get("regime") not in ("long", "short", "neutral"):
        reason = "unavailable_regime"
    elif features["regime"] in ("long", "short") and features["regime"] != plan["side"]:
        reason = "opposing_regime"
    return {"champion": plan, "challenger": None if reason else plan, "reason": reason}


def observe(
    plan: dict[str, Any] | None, bars: Bars, start: int, *, funding: list[tuple[int, float, float]] | None,
    timeframe: Timeframe = TF, fixed_entry: float | None = None,
) -> dict[str, Any] | None:
    if not plan:
        return {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0}
    if not len(bars) or int(bars.ts[0]) != start:
        return None
    entry = fixed_entry if fixed_entry is not None else float(bars.o[0])
    direction = 1 if plan["side"] == "long" else -1
    if (plan["target1"] - entry) * direction <= 0 or (entry - plan["stop"]) * direction <= 0:
        return {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0, "reason": "open_outside_plan"}
    risk = abs(entry - plan["stop"])
    r = resolve_plan(side=plan["side"], entry=entry, stop=plan["stop"], target1=plan["target1"],
                     invalidation=plan["invalidation"], created_at=start, tf_ms=timeframe.ms,
                     ts=bars.ts, o=bars.o, h=bars.h, low=bars.l, c=bars.c, horizon_bars=len(bars) if fixed_entry is not None else HORIZON_BARS)
    if r.outcome is None or r.exit_price is None or r.exit_ts is None or r.r is None:
        return None
    fees = cost_r(entry, r.exit_price, plan["stop"], COST_MODEL["fee_bps_per_side"], COST_MODEL["slippage_bps_per_side"])
    # Within an exit bar OHLC provides no ordering of funding and an intrabar exit. Withhold its comparability.
    uncertain_funding = funding is not None and r.outcome in ("sl", "tp") and any(
        r.exit_ts < ts < r.exit_ts + timeframe.ms for ts, _, _ in funding
    )
    funding_r = (None if funding is None or uncertain_funding else
                 sum(-direction * mark * rate / risk for ts, rate, mark in funding if start < ts < r.exit_ts + timeframe.ms))
    return {"acted": True, "net_r": r.r - fees + (funding_r or 0), "stress_r": r.r - 2 * fees + (funding_r or 0),
            "funding_r": funding_r, "exit_at": r.exit_ts + timeframe.ms, "exit": r.outcome,
            "ambiguous": r.ambiguous, "gross_r": r.r, "cost_r": fees, "entry": entry,
            "exit_price": r.exit_price, "bars_held": r.bars_seen}


def independent_slots(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    boundary: dict[str, int] = {}
    used = []
    ready = (row for row in rows if row["eligible"] and row["starts_at"] is not None)
    for row in sorted(ready, key=lambda r: (r["starts_at"], r["symbol"], r["id"])):
        symbol = row["symbol"]
        if row["starts_at"] >= boundary.get(symbol, 0):
            used.append(row)
            boundary[symbol] = row["starts_at"] + HORIZON
    return used


def independent(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in independent_slots(rows) if row["result"]
            and not any(arm.get("ambiguous") for arm in row["result"].values())]


def _resample(blocks: int, rng: np.random.Generator) -> np.ndarray:
    starts = rng.integers(0, blocks, size=(blocks + BLOCK_DAYS - 1) // BLOCK_DAYS)
    return ((starts[:, None] + np.arange(BLOCK_DAYS)) % blocks).ravel()[:blocks]


def deflated_sharpe(values: np.ndarray, references: list[np.ndarray], registry_count: int) -> float | None:
    sharpes = [float(row.mean() / row.std(ddof=1)) for row in references if row.std(ddof=1) > 0]
    if len(sharpes) < 2 or len(values) < MIN_COVERAGE or registry_count < 2 or values.std(ddof=0) == 0:
        return None
    sd = float(values.std(ddof=1))
    standard = (values - values.mean()) / values.std(ddof=0)
    sharpe = float(values.mean() / sd)
    normal, gamma = NormalDist(), 0.5772156649015329
    expected = float(np.std(sharpes, ddof=1)) * ((1 - gamma) * normal.inv_cdf(1 - 1 / registry_count)
                                                + gamma * normal.inv_cdf(1 - 1 / (registry_count * math.e)))
    denominator = 1 - float(np.mean(standard**3)) * sharpe + (float(np.mean(standard**4)) - 1) * sharpe**2 / 4
    return normal.cdf((sharpe - expected) * math.sqrt(len(values) - 1) / math.sqrt(denominator)) if denominator > 0 else None


def comparison(rows: list[dict[str, Any]], registry_count: int) -> dict[str, Any]:
    resolved = independent(rows)
    used = [row for row in resolved if all(arm["funding_r"] is not None for arm in row["result"].values())]
    assets = {}
    for symbol in STUDY["markets"]:
        seen = [row for row in rows if row["symbol"] == symbol]
        cohort = [row for row in used if row["symbol"] == symbol]
        assets[symbol] = {"seen": sum(row["decision"] is not None for row in seen),
                          "resolved": sum(bool(row["result"]) for row in seen), "n": len(cohort),
                          "champion_acted": sum(row["result"]["champion"]["acted"] for row in cohort),
                          "challenger_acted": sum(row["result"]["challenger"]["acted"] for row in cohort)}
        if ":" in symbol:
            acted_rows = [row for row in resolved if row["symbol"] == symbol and any(
                arm["acted"] for arm in row["result"].values())]
            comparable = sum(all(arm["funding_r"] is not None for arm in row["result"].values()) for row in acted_rows)
            assets[symbol].update(funding_comparable=comparable, funding_sample=len(acted_rows))
        if len(cohort) >= MIN_COVERAGE:
            assets[symbol].update(_metrics(cohort, registry_count))
    counts = {arm: sum(row["result"][arm]["acted"] for row in used) for arm in ("champion", "challenger")}
    result = {"n": len(used), "assets": assets, "acted": counts, "registry_count": registry_count,
              "first": used[0]["starts_at"] if used else None, "last": used[-1]["starts_at"] if used else None,
              "input_sha256": json_sha256([[row["id"], row["result"]] for row in used]),
              "all_funding_comparable": all(
                  asset["funding_comparable"] >= MIN_COVERAGE and
                  asset["funding_comparable"] >= STUDY["promotion"]["minimum_perp_funding_coverage"] * asset["funding_sample"]
                  for symbol, asset in assets.items() if ":" in symbol)}
    if len(used) >= MIN_COVERAGE:
        result.update(_metrics(used, registry_count))
    return result


def _metrics(rows: list[dict[str, Any]], registry_count: int) -> dict[str, Any]:
    names = ("champion", "challenger")
    # Pair both arms by the common opportunity day. Equity realizes at actual simulated exit day.
    day = rows[0]["starts_at"] // DAY_MS
    end = max(max(row["starts_at"], *(arm.get("exit_at", 0) for arm in row["result"].values())) for row in rows) // DAY_MS
    days = end - day + 1
    values = np.zeros((days, 2))
    equity = np.zeros_like(values)
    volume = np.zeros(days)
    stress = []
    for row in rows:
        i = row["starts_at"] // DAY_MS - day
        volume[i] += 1
        for j, arm in enumerate(names):
            record = row["result"][arm]
            values[i, j] += record["net_r"]
            equity[record.get("exit_at", row["starts_at"]) // DAY_MS - day, j] += record["net_r"]
        stress.append([row["result"][arm]["stress_r"] for arm in names])
    risk = STUDY["promotion"]["risk_fraction"]
    returns = equity * risk
    dd = return_drawdown(returns.T, percentage=True).tolist() if np.all(returns > -1) else [None, None]
    stress_means = np.mean(stress, axis=0)
    result = {"mean_r": dict(zip(names, (values.sum(axis=0) / len(rows)).tolist(), strict=True)),
              "mean_delta": float((values[:, 1] - values[:, 0]).sum() / len(rows)),
              "drawdown": dict(zip(names, dd, strict=True)), "occupied_days": int(np.count_nonzero(volume)),
              "stress_challenger": float(stress_means[1]), "stress_delta": float(stress_means[1] - stress_means[0])}
    if result["occupied_days"] < MIN_COVERAGE:
        return result
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    estimates = []
    for _ in range(REPLICATES):
        indices = _resample(days, rng)
        count = volume[indices].sum()
        if count:
            est = values[indices].sum(axis=0) / count
            estimates.append([est[0], est[1], est[1] - est[0]])
    samples = np.array(estimates)
    daily_sharpes = [float(arm.mean() / arm.std(ddof=1)) for arm in returns.T if arm.std(ddof=1) > 0]
    return result | {"delta_95": interval(samples[:, 2]), "champion_95": interval(samples[:, 0]),
                     "challenger_95": interval(samples[:, 1]),
                     "dsr_valid_sharpes": len(daily_sharpes),
                     "dsr_sharpe_variance": float(np.var(daily_sharpes, ddof=1)) if len(daily_sharpes) >= 2 else None,
                     "dsr": deflated_sharpe(returns[:, 1], [returns[:, 0], returns[:, 1]], registry_count)}
