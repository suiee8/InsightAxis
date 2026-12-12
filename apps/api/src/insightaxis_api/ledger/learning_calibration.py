"""Offline calibration on receipt-backed, chronologically eligible analysis outcomes."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from ..provenance import json_sha256
from ..timeframes import Timeframe
from .dossiers import COST_MODEL
from .stats import MIN_SAMPLES, wilson
from .temporal_risk import BLOCK_DAYS, BOOTSTRAP_SEED, interval

DAY_MS = 86_400_000
EMBARGO_MS = BLOCK_DAYS * DAY_MS
REPLICATES = 2000
FEATURES = ("confidence", "atr_percentile", "cost_share", "trend_aligned")
MAX_ROWS = 20_000
HIGH_COST_SHARE = 0.25
PROTOCOL = {
    "version": 1, "features": FEATURES, "embargo_ms": EMBARGO_MS, "block_days": BLOCK_DAYS,
    "bootstrap_replicates": REPLICATES, "bootstrap_seed": BOOTSTRAP_SEED, "minimum": MIN_SAMPLES,
    "cost_model": COST_MODEL, "high_cost_share": HIGH_COST_SHARE,
    "training": "ridge logistic, Platt scaling on separate chronological calibration fold",
    "net_r": "Bayesian beta on target hits plus conditional return means in frozen probability bands",
}
PROTOCOL_HASH = json_sha256(PROTOCOL)


class CalibrationTrial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    venue: str = Field(max_length=32)
    symbol: str = Field(max_length=64)
    timeframe: Literal["4h", "1d"]
    stream: Literal["paper", "replay"]
    engine_fingerprint: str = Field(pattern=r"^[0-9a-f]{16}$")
    start: int = Field(ge=0)
    fit_end: int = Field(ge=0)
    calibration_end: int = Field(ge=0)
    validation_end: int = Field(ge=0)
    ridge: float = Field(default=1.0, gt=0, le=100)

    @model_validator(mode="after")
    def check_dates(self):
        if not (self.start < self.fit_end < self.calibration_end - EMBARGO_MS < self.validation_end - 2 * EMBARGO_MS):
            raise ValueError("Fit, calibration and validation need ordered windows with a seven-day embargo.")
        if self.stream == "replay" and self.validation_end > PRE_HOLDOUT_END_MS:
            raise ValueError("Replay calibration must end before the sealed interval.")
        if self.stream == "paper" and self.start < HOLDOUT_END_MS:
            raise ValueError("Paper calibration must begin after the sealed interval.")
        if self.validation_end - self.start > 3660 * DAY_MS:
            raise ValueError("Use a calibration period of at most ten years.")
        return self

    def windows(self) -> tuple[tuple[int, int], ...]:
        return ((self.start, self.fit_end), (self.fit_end + EMBARGO_MS, self.calibration_end),
                (self.calibration_end + EMBARGO_MS, self.validation_end))


def feature_vector(receipt: dict[str, Any]) -> list[float] | None:
    a, f = receipt["analysis"], receipt["features"]
    plan = a.get("plan") or {}
    confidence, volatility, cost, rewards = a.get("confidenceScore"), f.get("volatility_percentile"), receipt.get("cost_at_target_r"), plan.get("rr")
    target_r = rewards[0] if isinstance(rewards, list) and rewards else plan.get("rr1")
    if not all(isinstance(x, (int, float)) and np.isfinite(x) for x in (confidence, volatility, cost, target_r)) or target_r <= 0:
        return None
    return [confidence / 100, volatility / 100, cost / target_r, float(f.get("regime") == plan.get("side"))]


def eligible_rows(records: Iterable[dict[str, Any]], start: int, end: int) -> list[dict[str, Any]]:
    accepted = []
    unavailable_until = start
    for row in records:
        receipt, observed = row["dossier"], row["outcome"]
        inputs = receipt.get("inputs")
        decision_at = row["created_at"]
        label_at = observed.get("label_available_at")
        coverage = receipt.get("coverage") == "captured" and receipt.get("cost_model") == COST_MODEL
        if receipt["stream"] == "replay":
            coverage = coverage and bool(receipt.get("provenance", {}).get("archive_receipt_sha256"))
        if not coverage or label_at is None or not unavailable_until <= decision_at < label_at <= end or not inputs:
            continue
        if observed["data_quality"] != "closed_ohlcv" or observed["outcome"] not in ("tp", "sl", "expired", "invalidated"):
            continue
        if any(not isinstance(i.get("first"), int) or not isinstance(i.get("last"), int) or not i.get("sha256") or
               i["first"] < start or i["last"] + Timeframe(i["timeframe"]).ms > decision_at for i in inputs if i.get("count")):
            continue
        x = feature_vector(receipt)
        if x is None:
            continue
        accepted.append({"id": row["id"], "at": decision_at, "x": x, "y": int(observed["outcome"] == "tp"),
                         "label_available_at": label_at,
                         "receipts": [row["dossier_sha256"], row["outcome_sha256"]],
                         "net_r": observed["net_r"]})
        unavailable_until = label_at
    return accepted


def sigmoid(logits: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(logits, -30, 30)))


def fit_logistic(x: np.ndarray, y: np.ndarray, ridge: float) -> np.ndarray:
    x = np.column_stack((np.ones(len(x)), x))
    penalty = np.eye(x.shape[1]) * ridge
    penalty[0, 0] = ridge / 100
    beta = np.zeros(x.shape[1])
    for _ in range(60):
        p = sigmoid(x @ beta)
        w = np.maximum(1e-8, p * (1 - p))
        step = np.linalg.solve((x.T * w) @ x + penalty, x.T @ (y - p) - penalty @ beta)
        scale = max(1.0, float(np.linalg.norm(step)))
        beta += step / scale
        if scale == 1 and np.linalg.norm(step) < 1e-8:
            break
    return beta


def predict(model: dict[str, Any], x: np.ndarray) -> np.ndarray:
    x = (x - model["center"]) / model["scale"]
    intercept, *weights = model["weights"]
    calibration_intercept, calibration_slope = model["calibration"]
    return sigmoid(calibration_intercept + calibration_slope * (intercept + x @ weights))


def probability_bands(probability: np.ndarray) -> np.ndarray:
    return np.minimum((probability * 5).astype(int), 4)


def score_candidate(model: dict[str, Any], receipt: dict[str, Any]) -> dict[str, Any]:
    x = feature_vector(receipt)
    if x is None:
        return {"action": "abstain", "reason": "missing_features"}
    p = predict(model, np.array([x]))
    band = model["bands"][int(probability_bands(p)[0])]
    credible = band.get("credible_95")
    if credible is None:
        return {"action": "abstain", "reason": "insufficient_band_coverage", "n": band["n"]}
    reason = "high_cost" if x[2] > HIGH_COST_SHARE else "negative_lower_bound" if credible[0] < 0 else None
    return {"action": "abstain" if reason else "paper", "reason": reason, "n": band["n"],
            "target_probability": float(p[0]), "target_probability_band_95": band["target_probability_band_95"],
            "expected_net_r": band["expected_net_r"], "credible_95": credible}


def _band_returns(calibration: list[dict[str, Any]], p: np.ndarray) -> list[dict[str, Any]]:
    bands = []
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    buckets = probability_bands(p)
    for band in range(5):
        rows = [row for i, row in enumerate(calibration) if buckets[i] == band]
        hits = np.array([row["net_r"] for row in rows if row["y"]])
        misses = np.array([row["net_r"] for row in rows if not row["y"]])
        result: dict[str, Any] = {"band": band, "n": len(rows), "needed": MIN_SAMPLES}
        if len(rows) >= MIN_SAMPLES and len(hits) >= 2 and len(misses) >= 2:
            prob = rng.beta(len(hits) + 1, len(misses) + 1, REPLICATES)
            hit_means = rng.normal(hits.mean(), hits.std(ddof=1) / np.sqrt(len(hits)), REPLICATES)
            miss_means = rng.normal(misses.mean(), misses.std(ddof=1) / np.sqrt(len(misses)), REPLICATES)
            posterior = prob * hit_means + (1 - prob) * miss_means
            result.update(expected_net_r=float(posterior.mean()), credible_95=interval(posterior),
                          target_probability_band_95=interval(prob))
        bands.append(result)
    return bands


def calibration_report(
    fit: list[dict[str, Any]], calibration: list[dict[str, Any]], validation: list[dict[str, Any]], ridge: float,
) -> dict[str, Any]:
    sizes = {"fit": len(fit), "calibration": len(calibration), "validation": len(validation)}
    result = {"sizes": sizes, "minimum_per_fold": MIN_SAMPLES, "status": "collecting"}
    if min(sizes.values()) < MIN_SAMPLES or any(len({row["y"] for row in rows}) < 2 for rows in (fit, calibration)):
        return result
    x = np.array([row["x"] for row in fit])
    y = np.array([row["y"] for row in fit])
    center, scale = x.mean(axis=0), x.std(axis=0)
    scale[scale < 1e-8] = 1
    weights = fit_logistic((x - center) / scale, y, ridge)
    cx = (np.array([row["x"] for row in calibration]) - center) / scale
    calibrator = fit_logistic((weights[0] + cx @ weights[1:])[:, None], np.array([row["y"] for row in calibration]), 1.0)
    if calibrator[1] <= 0:
        return result | {"status": "no_forward_signal"}
    model = {"center": center.tolist(), "scale": scale.tolist(), "weights": weights.tolist(),
             "calibration": calibrator.tolist(), "baseline": (int(y.sum()) + 1) / (len(y) + 2)}
    model["bands"] = _band_returns(calibration, predict(model, np.array([row["x"] for row in calibration])))
    vx = np.array([row["x"] for row in validation])
    vy = np.array([row["y"] for row in validation])
    return result | {"status": "offline_only", "model": model,
                     "validation": validation_metrics(vy, predict(model, vx), model["baseline"], validation)}


def validation_metrics(y: np.ndarray, p: np.ndarray, baseline: float, rows: list[dict[str, Any]]) -> dict[str, Any]:
    cal = []
    groups = probability_bands(p)
    for band in range(5):
        mask = groups == band
        n = int(mask.sum())
        row = {"band": band, "n": n}
        if n >= MIN_SAMPLES:
            hits = int(y[mask].sum())
            row.update(mean_prediction=float(p[mask].mean()), observed=hits / n, wilson_95=wilson(hits, n))
        cal.append(row)
    loss = lambda q: -(y * np.log(q) + (1 - y) * np.log1p(-q))  # noqa: E731
    values = np.column_stack(((p - y) ** 2, loss(p), (baseline - y) ** 2, loss(baseline)))
    days = np.array([row["at"] // DAY_MS for row in rows])
    count = int(days[-1] - days[0] + 1)
    result = {"n": len(rows), "calendar_days": count, "occupied_days": len(np.unique(days)), "bins": cal}
    if count < MIN_SAMPLES or result["occupied_days"] < MIN_SAMPLES:
        return result
    days -= days[0]
    totals = np.zeros((count, 4))
    np.add.at(totals, days, values)
    volume = np.bincount(days, minlength=count)
    generator = np.random.default_rng(BOOTSTRAP_SEED)
    distributions = []
    for _ in range(REPLICATES):
        blocks = generator.integers(0, count, size=(count + BLOCK_DAYS - 1) // BLOCK_DAYS)
        samples = ((blocks[:, None] + np.arange(BLOCK_DAYS)) % count).ravel()[:count]
        n = volume[samples].sum()
        if n:
            distributions.append(totals[samples].sum(axis=0) / n)
    draws = np.array(distributions)
    return result | {name: {"mean": float(values[:, i].mean()), "block_95": interval(draws[:, i])}
                     for i, name in enumerate(("brier", "log_loss", "baseline_brier", "baseline_log_loss"))}
