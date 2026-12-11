"""Versioned, deterministic research records for individual analyses."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from typing import Any

import numpy as np
import talib
from pydantic import BaseModel, ConfigDict, Field, JsonValue

from ..store import Bars
from ..timeframes import Timeframe
from .feedback import review_path
from .replay import cost_r
from .resolve import HORIZON_BARS, Resolution, first_bar_open, resolve_plan
from .risk import FEE_BPS, SLIPPAGE_BPS
from .stats import MIN_SAMPLES, wilson

VERSION = 1
COST_MODEL = {"fee_bps_per_side": FEE_BPS, "slippage_bps_per_side": SLIPPAGE_BPS}
HINDSIGHT = "Hindsight, not a decision rule"
CAUSES = (
    "normal_variance", "cost_dominated", "stop_too_tight", "against_higher_timeframe",
    "extended_entry", "regime_mismatch", "volatility_spike", "poor_data", "slippage", "unclassified",
)
ANALYSIS_KEYS = (
    "id", "createdAt", "asOf", "venue", "symbol", "timeframe", "bias", "confidence", "confidenceScore",
    "setup", "pattern", "waveType", "timeframes", "ew", "plan", "packetHash", "engineFingerprint", "source",
)


class SnapshotIn(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    version: int = Field(ge=1)
    packet: dict[str, JsonValue] | None = None
    inputs: list[dict[str, JsonValue]] | None = Field(default=None, max_length=6)
    lastClosedPrice: float | None = Field(default=None, gt=0)
    regime: str | None = None
    volatilityPercentile: float | None = Field(default=None, ge=0, le=100)
    higherRegime: dict[str, str | None] | None = None


def snapshot_facts(packet: dict[str, Any]) -> dict[str, Any]:
    rows = packet.get("facts")
    return {f["id"]: f["value"] for f in rows if isinstance(f, dict) and isinstance(f.get("id"), str) and "value" in f} \
        if isinstance(rows, list) else {}


def dossier(verdict: dict[str, Any], stream: str, plan: dict[str, Any] | None) -> dict[str, Any]:
    snapshot = verdict.get("analysisSnapshot") or {}
    packet = snapshot.get("packet") or {}
    facts = snapshot_facts(packet)
    return {
        "version": VERSION,
        "stream": stream,
        "analysis": {key: verdict.get(key) for key in ANALYSIS_KEYS},
        "inputs": snapshot.get("inputs"),
        "last_closed_price": snapshot.get("lastClosedPrice"),
        "packet": packet or None,
        "features": {
            "atr": facts.get("atr.14"),
            "atr_pct": facts.get("atr.pct"),
            "regime": snapshot.get("regime"),
            "higher_regime": snapshot.get("higherRegime"),
            "volatility_percentile": snapshot.get("volatilityPercentile"),
            "funding_percent_per_interval": facts.get("deriv.funding"),
            "open_interest": facts.get("deriv.oi"),
        },
        "cost_model": COST_MODEL,
        "cost_at_target_r": cost_r(plan["entry"], plan["target1"], plan["stop"], FEE_BPS, SLIPPAGE_BPS)
        if plan else None,
        "coverage": "captured" if packet and snapshot.get("inputs") else "legacy_partial",
    }


def data_quality(resolution: Resolution) -> str:
    return "ambiguous_exit_bar" if resolution.ambiguous else "closed_ohlcv"


def trend_regime(bars: Bars) -> str | None:
    if len(bars) < 30:
        return None
    adx = talib.ADX(bars.h, bars.l, bars.c, timeperiod=14)[-1]
    plus = talib.PLUS_DI(bars.h, bars.l, bars.c, timeperiod=14)[-1]
    minus = talib.MINUS_DI(bars.h, bars.l, bars.c, timeperiod=14)[-1]
    if not np.isfinite([adx, plus, minus]).all():
        return None
    return "neutral" if adx < 25 or plus == minus else "long" if plus > minus else "short"


def track_thesis(
    row: dict[str, Any], receipt: dict[str, Any], bars: Bars, bar_index: int, tf_ms: int,
    regime: str | None, higher_regime: str | None,
) -> dict[str, Any]:
    price = float(bars.c[bar_index])
    sign = 1 if row["side"] == "long" else -1
    risk = abs(row["entry"] - row["stop"])
    invalidation = row["invalidation"]
    close_at = int(bars.ts[bar_index]) + tf_ms
    higher = receipt["features"].get("higher_regime") or {}
    plan = receipt["analysis"].get("plan") or {}
    return {
        "closed_at": close_at, "price": price, "age_ms": close_at - row["created_at"],
        "price_vs_entry_r": sign * (price - row["entry"]) / risk,
        "distance_to_stop_r": sign * (price - row["stop"]) / risk,
        "distance_to_target_r": [sign * (target - price) / risk for target in plan.get("targets", [row["target1"]])],
        "invalidation": None if invalidation is None else "broken" if sign * (price - invalidation) < 0 else "intact",
        "regime": regime, "initial_regime": receipt["features"]["regime"],
        "higher_timeframe": higher.get("timeframe"), "higher_regime": higher_regime,
        "initial_higher_regime": higher.get("regime"),
    }


def outcome(row: dict[str, Any], bars: Bars, res: Resolution, tf_ms: int) -> dict[str, Any]:
    path = review_path(row, bars, res)
    return {
        "version": VERSION,
        "exit_reason": path["review_reason"],
        "outcome": res.outcome,
        "exit_price": res.exit_price,
        "exit_bar_open_at": res.exit_ts,
        "label_available_at": res.exit_ts + tf_ms,
        "gross_r": res.r,
        "net_r": path["review_net_r"],
        "mfe_r": path["mfe_r"],
        "mae_r": path["mae_r"],
        "bars_held": res.bars_seen,
        "time_to_stop_ms": res.exit_ts + tf_ms - row["created_at"] if res.outcome == "sl" else None,
        "time_to_target_ms": res.exit_ts + tf_ms - row["created_at"] if res.outcome == "tp" else None,
        "observed_slippage_r": None,
        "modeled_slippage_r": cost_r(row["entry"], res.exit_price, row["stop"], 0, SLIPPAGE_BPS),
        "data_quality": data_quality(res),
        "cost_model": COST_MODEL,
    }


def post_mortem(
    row: dict[str, Any], receipt: dict[str, Any], observed: dict[str, Any], bars: Bars, start: int, tf_ms: int,
) -> dict[str, Any] | None:
    """Compare plans once the entire original horizon has closed and is contiguous."""
    horizon = row.get("horizon_bars", HORIZON_BARS)
    if len(bars) < start + horizon or any(
        int(bars.ts[start + i]) != first_bar_open(row["created_at"], tf_ms) + i * tf_ms for i in range(horizon)
    ):
        return None
    window = slice(start, start + horizon)
    entry, stop, target = row["entry"], row["stop"], row["target1"]
    direction = 1 if row["side"] == "long" else -1
    risk = abs(entry - stop)
    atr = receipt["features"]["atr"]

    def net_r(exit_price: float, variant_entry: float = entry) -> float:
        # Normalize all alternatives to original entry-stop risk for a like-for-like comparison.
        return direction * (exit_price - variant_entry) / risk - cost_r(
            entry, exit_price + variant_entry - entry, stop, FEE_BPS, SLIPPAGE_BPS,
        )

    def compare(new_entry: float, new_stop: float, new_target: float, delay: int = 0) -> dict[str, Any]:
        if direction * (new_entry - new_stop) <= 0 or direction * (new_target - new_entry) <= 0 or new_stop <= 0:
            return {"status": "invalid_plan"}
        resolution = resolve_plan(
            side=row["side"], entry=new_entry, stop=new_stop, target1=new_target,
            invalidation=row.get("invalidation"), created_at=int(bars.ts[start + delay]), tf_ms=tf_ms,
            ts=bars.ts[window], o=bars.o[window], h=bars.h[window], low=bars.l[window], c=bars.c[window],
            horizon_bars=horizon - delay,
        )
        return {"outcome": resolution.outcome, "net_r": net_r(resolution.exit_price, new_entry),
                "ambiguous": resolution.ambiguous}

    variants = {
        "stop_wider_0_5_atr": compare(entry, stop - direction * 0.5 * atr, target) if atr else {"status": "missing_atr"},
        "stop_wider_1_atr": compare(entry, stop - direction * atr, target) if atr else {"status": "missing_atr"},
        "nearer_target": compare(entry, stop, entry + (target - entry) / 2),
        "delayed_one_bar": compare(float(bars.o[start + 1]), stop, target, 1) if horizon > 1 else {"status": "no_next_bar"},
        "no_trade": {"net_r": 0.0},
        "hold_to_horizon": {"net_r": net_r(float(bars.c[start + horizon - 1]))},
    }
    later = slice(start + observed["bars_held"], start + horizon)
    later_target = bool((bars.h[later] >= target).any() if direction == 1 else (bars.l[later] <= target).any())
    exit_at = start + observed["bars_held"] - 1
    previous = float(bars.c[exit_at - 1]) if exit_at > start else receipt.get("last_closed_price")
    volatility_spike = bool(atr and previous and max(
        float(bars.h[exit_at] - bars.l[exit_at]), abs(float(bars.h[exit_at]) - previous),
        abs(float(bars.l[exit_at]) - previous),
    ) >= 2 * atr)
    return {
        "version": VERSION, "label": HINDSIGHT,
        "available_at": int(bars.ts[start + horizon - 1]) + tf_ms,
        "variants": variants, "later_original_target_touched": later_target,
        "attribution": attribution(row, receipt, observed, later_target=later_target, volatility_spike=volatility_spike),
    }


def attribution(
    row: dict[str, Any], receipt: dict[str, Any], observed: dict[str, Any], *, later_target: bool,
    volatility_spike: bool = False,
) -> dict[str, list[str]] | None:
    if observed["net_r"] >= 0:
        return None
    ex_ante, ex_post = [], []
    risk = abs(row["entry"] - row["stop"])
    opposite = "short" if row["side"] == "long" else "long"
    htf = next((tf for tf in receipt["analysis"].get("timeframes") or [] if tf.get("bias") not in
                (None, "unavailable") and tf.get("timeframe") in ("1d", "4h", "1h") and
                Timeframe(tf["timeframe"]).ms > Timeframe(row["timeframe"]).ms), None)
    if htf and htf["bias"] == opposite:
        ex_ante.append("against_higher_timeframe")
    if receipt["features"]["regime"] == opposite:
        ex_ante.append("regime_mismatch")
    atr = receipt["features"]["atr"]
    hma = snapshot_facts(receipt.get("packet") or {}).get("hma21.value")
    if atr and isinstance(hma, (int, float)) and (row["entry"] - hma) * (1 if row["side"] == "long" else -1) >= 2 * atr:
        ex_ante.append("extended_entry")
    if receipt["coverage"] != "captured" or observed["data_quality"] != "closed_ohlcv":
        ex_post.append("poor_data")
    if observed["gross_r"] >= 0:
        ex_post.append("cost_dominated")
    if volatility_spike:
        ex_post.append("volatility_spike")
    if observed.get("observed_slippage_r") is not None and observed["observed_slippage_r"] > observed["modeled_slippage_r"]:
        ex_post.append("slippage")
    if observed["outcome"] == "sl" and later_target and atr and risk <= atr and not observed["data_quality"].startswith("ambiguous"):
        ex_post.append("stop_too_tight")
    if not ex_ante and not ex_post:
        ex_post.append("normal_variance" if (htf or receipt["features"]["regime"]) and atr else "unclassified")
    return {"ex_ante": ex_ante, "ex_post": ex_post}


def attribution_counts(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[tuple, list[dict[str, Any]]] = defaultdict(list)
    for row in records:
        groups[tuple(row[key] for key in ("stream", "symbol", "timeframe", "setup", "regime", "fingerprint"))].append(row)
    result = []
    for key, rows in groups.items():
        # Use only disjoint observation windows to avoid counting repeated analyses on the same candles.
        independent = []
        available_at = -1
        for row in sorted(rows, key=lambda item: (item["created_at"], item["available_at"], item["id"])):
            if row["created_at"] >= available_at:
                independent.append(row)
                available_at = row["available_at"]
        n = len(independent)
        group = dict(zip(("stream", "symbol", "timeframe", "setup", "regime", "fingerprint"), key, strict=True))
        group.update(n=n, minimum=MIN_SAMPLES, first_at=independent[0]["created_at"], last_at=available_at,
                     cost_model=COST_MODEL)
        if n >= MIN_SAMPLES:
            group["causes"] = {}
            for cause in CAUSES:
                count = sum(cause in row["causes"] for row in independent)
                group["causes"][cause] = {"count": count, "rate": count / n, "wilson_95": wilson(count, n)}
        result.append(group)
    return result


def replay_records(
    run: dict[str, Any], decisions: Iterable[dict[str, Any]], trades: Iterable[dict[str, Any]], bars: Bars, tf_ms: int,
) -> Iterable[tuple[dict[str, Any], dict[str, Any] | None, dict[str, Any] | None]]:
    trades_by_time = {trade["created_at"]: trade for trade in trades}
    for decision in decisions:
        t = decision["createdAt"]
        learning = decision.get("learning") or {}
        plan = decision["plan"]
        verdict = decision | {
            "asOf": decision["barT"], "venue": run["venue"], "symbol": run["symbol"], "timeframe": run["timeframe"],
            "engineFingerprint": run["fingerprint"], "timeframes": learning.get("timeframes"),
            "packetHash": learning.get("packetHash"), "analysisSnapshot": learning.get("snapshot"),
            "plan": plan | {"targets": learning.get("targets") or [plan["target1"]]} if plan else None,
        }
        receipt = dossier(verdict, "replay", plan)
        receipt["provenance"] = {"archive_receipt_sha256": run["archive_receipt_sha256"]}
        trade = trades_by_time.get(t)
        if trade is None or plan is None:
            yield receipt, None, None
            continue
        start = int(bars.ts.searchsorted(first_bar_open(t, tf_ms)))
        stop = start + trade["bars"]
        if stop > len(bars) or any(int(bars.ts[i]) != t + (i - start) * tf_ms for i in range(start, stop)):
            yield receipt, None, None
            continue
        row = plan | {"created_at": t, "timeframe": run["timeframe"]}
        resolution = Resolution(trade["outcome"], trade["exit_price"], trade["exit_ts"], trade["r_gross"],
                                trade["ambiguous"], trade["bars"])
        window = slice(start, stop)
        observed = outcome(row, Bars(bars.ts[window], bars.o[window], bars.h[window], bars.l[window],
                                     bars.c[window], bars.v[window]), resolution, tf_ms)
        yield receipt, observed, post_mortem(row, receipt, observed, bars, start, tf_ms)
