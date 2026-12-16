"""Paper research governance. Live analysis has no dependency on these policy pointers."""

from __future__ import annotations

import math
import os
import stat
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

from insightaxis_api import record_json

from ..provenance import json_sha256
from .learning_calibration import BOOTSTRAP_SEED, DAY_MS, REPLICATES
from .shadow_policy import (
    HORIZON,
    MIN_COVERAGE,
    STUDY,
    STUDY_HASH,
    _resample,
    comparison,
    independent,
    independent_slots,
)
from .store import LedgerStore
from .temporal_risk import interval


def _full(candidate: dict[str, Any], row: dict[str, Any]) -> bool:
    return row["result"][candidate["arm"]]["acted"] and row["result"][candidate["arm"]]["funding_r"] is not None


def _window_band(rows: list[dict[str, Any]]) -> list[float] | None:
    if len(rows) < 100:
        return None
    first = rows[0]["starts_at"] // DAY_MS
    n = rows[-1]["starts_at"] // DAY_MS - first + 1
    calendar: list[list[float]] = [[] for _ in range(n)]
    for row in rows:
        calendar[row["starts_at"] // DAY_MS - first].append(row["result"]["challenger"]["net_r"])
    samples = []
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    for _ in range(REPLICATES):
        draw = [value for i in _resample(n, rng) for value in calendar[i]]
        if len(draw) >= MIN_COVERAGE:
            samples.append(float(np.mean(draw[:MIN_COVERAGE])))
    return interval(np.asarray(samples)) if samples else None


def _cusum(reference: np.ndarray, current: np.ndarray) -> dict[str, Any]:
    sigma = float(reference.std(ddof=1))
    if not math.isfinite(sigma) or sigma <= 0:
        return {"n": len(current), "status": "reference_variance_unavailable"}
    mean = float(reference.mean())
    k, threshold = STUDY["drift"]["cusum_slack_sigma"], STUDY["drift"]["cusum_alert_sigma"]
    up = down = peak = 0.0
    for deviation in (current - mean) / sigma:
        up, down = max(0.0, up + deviation - k), max(0.0, down - deviation - k)
        peak = max(peak, up, down)
    return {"n": len(current), "status": "alert" if peak >= threshold else "within_limit",
            "reference_n": len(reference), "peak_sigma": float(peak), "threshold_sigma": threshold}


def drift(rows: list[dict[str, Any]]) -> dict[str, Any]:
    used = independent(rows)
    acted = [r for r in used if _full({"arm": "challenger"}, r)]
    seen = [r for r in rows if r["decision"] is not None]
    feed_gaps = sum(r["detail"] is not None for r in rows)
    missing_funding = sum(v["funding_r"] is None for r in rows if r["result"] for v in r["result"].values())
    result: dict[str, Any] = {"n": len(acted), "needed": 2 * MIN_COVERAGE, "feed_failures": feed_gaps,
                              "missing_funding": missing_funding, "observed_candles": len(seen)}
    if len(acted) < 2 * MIN_COVERAGE:
        return result | {"status": "collecting"}
    reference, current = acted[:MIN_COVERAGE], acted[-MIN_COVERAGE:]
    result["period_end"] = current[-1]["starts_at"]
    result["period_start"] = current[0]["starts_at"]
    result["cohort_sha256"] = json_sha256([row["id"] for row in reference + current])
    result["net_r"] = _cusum(*(np.array([r["result"]["challenger"]["net_r"] for r in group])
                                 for group in (reference, current)))
    calibration = [np.array([float(r["result"]["challenger"]["exit"] == "tp") - r["decision"]["probability"]
                             for r in group if r["decision"]["probability"] is not None]) for group in (reference, current)]
    result["calibration"] = _cusum(*calibration) if all(len(group) >= MIN_COVERAGE for group in calibration) else {
        "n": len(calibration[1]), "status": "collecting_probabilities",
    }
    features = {}
    cuts = [0, *STUDY["drift"]["feature_bins"], 1.000001]
    for key, scale in (("confidence", 1), ("atr_percentile", 100)):
        arrays = [np.array([r["decision"][key] / scale for r in group if r["decision"][key] is not None])
                  for group in (reference, current)]
        missing = 1 - len(arrays[1]) / len(current)
        if any(len(values) < MIN_COVERAGE for values in arrays):
            features[key] = {"n": len(arrays[1]), "status": "missing_data" if missing >= STUDY["drift"]["missing_share"]
                             else "collecting"}
            continue
        probabilities = [(np.histogram(values, cuts)[0] + 0.5) / (len(values) + (len(cuts) - 1) * 0.5)
                         for values in arrays]
        psi = float(((probabilities[1] - probabilities[0]) * np.log(probabilities[1] / probabilities[0])).sum())
        features[key] = {"n": len(arrays[1]), "psi": psi, "status": "alert" if psi >= STUDY["drift"]["psi_alert"]
                         else "within_limit"}
    return result | {"status": "monitoring", "features": features}


def evidence(store: LedgerStore, *, review_end: int | None = None) -> dict[str, Any]:
    study = store.shadow_study()
    if not study:
        return {"status": "waiting_for_paper_worker", "edge_status": "Unvalidated", "protocol_sha256": STUDY_HASH}
    rows = store.shadow_rows(study["id"])
    if review_end is not None:
        rows = [row for row in rows if row["starts_at"] is not None and row["starts_at"] + HORIZON < review_end]
    stats = comparison(rows, store.shadow_registry_count())
    limits = STUDY["promotion"]
    dd = stats.get("drawdown", {})
    lo = (stats.get("delta_95") or [0])[0]
    gates = {
        "independent_acted": min(stats["acted"].values()) >= limits["minimum_acted"],
        "positive_block_interval": lo > 0,
        "drawdown": dd.get("challenger") is not None and dd.get("champion") is not None and dd["challenger"] <= dd["champion"],
        "cross_asset": sum(m["n"] >= MIN_COVERAGE and m.get("mean_delta", 0) > 0 for m in stats["assets"].values())
        >= limits["markets_with_gain"],
        "double_cost": stats.get("stress_challenger", 0) > 0 and stats.get("stress_delta", 0) > 0,
        "funding": stats["all_funding_comparable"],
        "multiple_testing": stats.get("dsr") is not None and stats["dsr"] >= limits["minimum_dsr"],
    }
    frozen = {"study_id": study["id"], "protocol_sha256": STUDY_HASH, "stats": stats, "gates": gates}
    operational = []
    for symbol in STUDY["markets"]:
        row = next((item for item in rows if item["symbol"] == symbol), {})
        decision = row.get("decision") or {}
        operational.append({"symbol": symbol, "state": row.get("detail") or decision.get("quality", "waiting"),
                            "bar_at": row.get("bar_at"), "champion_plan": bool(decision.get("champion")),
                            "challenger_plan": bool(decision.get("challenger")), "reason": decision.get("reason")})
    return frozen | {"evaluation_sha256": json_sha256(frozen), "status": "unvalidated", "edge_status": "Unvalidated",
                     "manifest": study["manifest"], "promotion": study["promotion"], "drift": drift(rows),
                     "events": store.shadow_events(study["id"]), "operations": operational}


def owner_approval(root: Path) -> dict[str, Any] | None:
    path = root / "LEARNING_PROMOTION_APPROVED"
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > 8192 or os.path.islink(path):
            return None
        raw = path.read_bytes()
        body = record_json.loads(raw)
        return body if isinstance(body, dict) else None
    except (OSError, ValueError):
        return None


def promote(store: LedgerStore, root: Path, now: int) -> tuple[bool, str]:
    report = evidence(store)
    if "gates" not in report or not all(report["gates"].values()) or report["promotion"]:
        return False, "Prospective paper evidence has not met every promotion gate."
    current = report["manifest"]["policies"]
    approval = owner_approval(root)
    bound = {"study_id": report["study_id"], "candidate": current["challenger"], "previous": current["champion"],
             "rollback": current["champion"], "protocol_sha256": STUDY_HASH, "evaluation_sha256": report["evaluation_sha256"]}
    if not approval or any(approval.get(key) != value for key, value in bound.items()):
        return False, "Create the owner approval for this exact paper study and evaluation."
    approved_at = approval.get("approved_at_ms")
    if type(approved_at) is not int or not 0 <= now - approved_at <= STUDY["promotion"]["approval_max_age_days"] * DAY_MS:
        return False, "The dated owner approval is outside its validity window."
    cohort = [r for r in independent(store.shadow_rows(report["study_id"])) if _full({"arm": "challenger"}, r)]
    band = _window_band(cohort)
    if band is None:
        return False, "The 30-outcome rollback interval could not be frozen."
    if evidence(store).get("evaluation_sha256") != report["evaluation_sha256"]:
        return False, "Paper evidence changed. Review the new evidence receipt before approving."
    digest = json_sha256(approval)
    date = datetime.fromtimestamp(now / 1000, UTC)
    quarter = datetime(date.year, ((date.month - 1) // 3) * 3 + 1, 1, tzinfo=UTC)
    accepted = store.promote_shadow(report["study_id"], now, int(quarter.timestamp() * 1000), digest,
                                    bound | {"activated_at": now, "approval_sha256": digest, "rollback_95": band})
    return (True, "Paper research champion promoted.") if accepted else (False, "The quarterly limit or approval has been used.")


def monitor(store: LedgerStore, now: int) -> None:
    study = store.shadow_study()
    if not study:
        return
    rows = store.shadow_rows(study["id"])
    report = drift(rows)
    if report.get("cohort_sha256"):
        assessments = [report["net_r"], report["calibration"], *report["features"].values()]
        kind = "drift_alert" if any(row["status"] in ("alert", "missing_data") for row in assessments) else "drift_check"
        store.put_shadow_event(study["id"], now, kind, report)
    promotion = study.get("promotion")
    if not promotion:
        return
    after = []
    for row in independent_slots(row for row in rows if (row["seen_at"] or 0) >= promotion["activated_at"]):
        if row["starts_at"] + HORIZON > now or not row["decision"].get("challenger"):
            continue
        if not row["result"] or row["result"]["challenger"].get("ambiguous") or row["result"]["challenger"]["funding_r"] is None:
            store.put_shadow_event(study["id"], now, "rollback_data_gap", {"observation": row["id"]})
            break
        if _full({"arm": "challenger"}, row):
            after.append(row)
    lo, hi = promotion["rollback_95"]
    for start in range(0, len(after) - MIN_COVERAGE + 1, MIN_COVERAGE):
        group = after[start:start + MIN_COVERAGE]
        value = float(np.mean([row["result"]["challenger"]["net_r"] for row in group]))
        if value < lo or value > hi:
            store.rollback_shadow(study["id"], now, promotion,
                                  {"n": len(group), "mean_r": value, "interval_95": [lo, hi],
                                   "receipt": json_sha256([r["id"] for r in group])})
            return
