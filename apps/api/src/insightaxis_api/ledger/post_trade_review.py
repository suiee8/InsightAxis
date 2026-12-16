"""Provider review projects safe dossier facts and accepts evidence references only."""

from __future__ import annotations

import asyncio
import math
import re
import time
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from insightaxis_api import record_json

from ..ai.service import AiService
from ..market_scope import MARKETS
from ..provenance import json_sha256
from .dossiers import snapshot_facts
from .learning_calibration import DAY_MS
from .learning_weekly import last_week_end, weekly_learning_report
from .shadow_governance import evidence
from .store import LedgerStore

_FACT_KEY = re.compile(r"^[a-z][a-z0-9_.-]{0,64}$")
_PRIVATE_KEY = re.compile(r"(?:credential|password|secret|(?:^|[_.-])(?:token|apikey|api_key|private_key)(?:$|[_.-]))")
_MARKETS = {item["symbol"] for item in MARKETS}
AllowedHypothesis = Literal["cost_pressure", "stop_width", "trend_alignment", "volatility_shift", "data_quality"]
AllowedMeasure = Literal["paired_net_r", "target_before_stop", "stop_out_then_target", "missing_data"]


class Hypothesis(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mechanism: AllowedHypothesis
    support: list[str] = Field(min_length=1, max_length=8)
    contradict: list[str] = Field(min_length=1, max_length=8)
    measure: AllowedMeasure


class ReviewAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    observations: list[str] = Field(min_length=1, max_length=12)
    hypotheses: list[Hypothesis] = Field(max_length=5)


def validate_review(answer: str, facts: dict[str, Any]) -> dict[str, Any]:
    if len(answer) > 20_000:
        raise ValueError("Oversized review answer")
    review = ReviewAnswer.model_validate_json(answer)
    refs = set(review.observations)
    for idea in review.hypotheses:
        if set(idea.support) & set(idea.contradict):
            raise ValueError("Evidence cannot be used on both sides of a single hypothesis")
        refs.update(idea.support)
        refs.update(idea.contradict)
    if not refs <= facts.keys():
        raise ValueError("Unrecognized evidence reference")
    return review.model_dump() | {"cited_facts": {key: facts[key] for key in sorted(refs)}}


def _safe_numbers(row: dict[str, Any]) -> dict[str, float]:
    return {k: v for k, v in row.items() if isinstance(k, str) and _FACT_KEY.fullmatch(k) and not _PRIVATE_KEY.search(k)
            and type(v) in (int, float) and math.isfinite(v)}


def review_facts(rows: list[dict[str, Any]], weekly: dict[str, Any]) -> dict[str, Any]:
    facts = {"completed_loss_reviews": weekly["completed_loss_reviews"], "end_utc_ms": weekly["week_ended_at"]}
    for i, item in enumerate(rows):
        receipt, observed = item["dossier"], item["outcome"]
        analysis = receipt["analysis"]
        if analysis["symbol"] not in _MARKETS or receipt["stream"] not in ("live", "paper"):
            continue
        facts[f"trade_{i + 1}_market"] = analysis["symbol"]
        facts[f"trade_{i + 1}_inputs"] = _safe_numbers(snapshot_facts(receipt["packet"] or {}))
        facts[f"trade_{i + 1}_features"] = _safe_numbers(receipt["features"])
        facts[f"trade_{i + 1}_decision"] = _safe_numbers({
            "confidence": analysis.get("confidenceScore"), "observed_at": analysis["createdAt"],
            "at_target_cost_r": receipt.get("cost_at_target_r"), **(analysis.get("plan") or {}),
        })
        facts[f"trade_{i + 1}_outcome"] = _safe_numbers(observed)
    for i, group in enumerate(g for g in weekly["groups"] if g.get("causes")):
        if group.get("symbol") not in _MARKETS or group.get("stream") not in ("live", "paper", "replay"):
            continue
        facts[f"attribution_{i + 1}"] = {"asset": group["symbol"], "source": group["stream"], "n": group["n"],
                                        "causes": group["causes"]}
    return facts


async def run_weekly_provider_review(store: LedgerStore, ai: AiService, now: int) -> None:
    end = last_week_end(now)
    weekly_learning_report(store, now)
    weekly = store.weekly_learning_report(end)
    if weekly is None or not store.claim_provider_review(end, now):
        return
    rows = store.review_extremes(end - 7 * DAY_MS, end)
    fallback: dict[str, Any] = {"mode": "deterministic", "reason": "insufficient_dossiers"}
    try:
        if len(rows) < 10:
            return
        facts = review_facts(rows, weekly["report"])
        if sum(key.endswith("_market") for key in facts) != 10:
            return
        shadow = evidence(store, review_end=end)
        if "stats" in shadow:
            stats = shadow["stats"]
            facts["shadow_coverage"] = {"pairs": stats["n"], "arms": stats["acted"], "period_end": stats["last"]}
            if stats.get("delta_95"):
                facts["paired_shadow"] = {"n": stats["n"], "delta": stats["mean_delta"], "interval_95": stats["delta_95"]}
            drift = shadow["drift"]
            facts["shadow_data_quality"] = {key: drift[key] for key in ("n", "feed_failures", "missing_funding")}
        for i, trial in enumerate(store.learning_trials(limit=10)["trials"]):
            if trial["created_at"] >= end or not trial["result"] or not trial["result"].get("validation"):
                continue
            validation = trial["result"]["validation"]
            metrics = {name: validation[name] for name in ("n", "brier", "baseline_brier", "log_loss", "baseline_log_loss") if name in validation}
            facts[f"calibration_{i + 1}"] = metrics
        messages = [
            {"role": "system", "content": "Return JSON only with observations (list of fact IDs) and hypotheses (ranked list of "
             "objects with mechanism, support (fact IDs), contradict (different fact IDs), and measure). Mechanisms: "
             "cost_pressure, stop_width, trend_alignment, volatility_shift, data_quality. Measures: paired_net_r, "
             "target_before_stop, stop_out_then_target, missing_data. Use only supplied evidence. Omit hypotheses that lack "
             "both supporting and contradicting evidence. Do not generate values, prose, trading instructions, or parameters."},
            {"role": "user", "content": record_json.dumps(facts).decode()},
        ]
        completion = await ai.complete(messages, None, "post_trade_review", review=lambda answer: validate_review(answer, facts))
        if not completion["ok"]:
            fallback["reason"] = completion["code"]
            return
        store.finish_provider_review(end, {"mode": "provider", "facts_sha256": json_sha256(facts),
                                           "review": completion["validated_review"]})
    except Exception:
        fallback["reason"] = "review_unavailable"
    finally:
        store.finish_provider_review(end, fallback)


async def provider_review_loop(store: LedgerStore, ai: AiService) -> None:
    while True:
        await run_weekly_provider_review(store, ai, int(time.time() * 1000))
        await asyncio.sleep(300)
