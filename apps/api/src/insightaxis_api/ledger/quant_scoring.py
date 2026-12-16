"""Fit and evaluate setup ranking on independent, settled paper decisions."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Generator, Iterable
from contextlib import closing
from sqlite3 import Connection
from typing import Any

import numpy as np

from insightaxis_api import record_json

from ..provenance import json_sha256
from .learning_calibration import DAY_MS, EMBARGO_MS, fit_logistic, sigmoid, validation_metrics
from .quant_studies import PROTOCOL, QuantStudies, decode
from .stats import MIN_SAMPLES, wilson
from .temporal_risk import BLOCK_DAYS, BOOTSTRAP_SEED

FOLD_MINIMUMS = (30, 60, 30)
EVALUATION_PROTOCOL = {"version": 2, "minimums": FOLD_MINIMUMS, "embargo_ms": EMBARGO_MS,
                       "comparison": "independent paired opportunities in the locked validation window"}


def features(body: dict, plan: dict) -> list[float]:
    direction = 1 if plan["side"] == "long" else -1
    return [body["confidence"], body["volatility"], direction * body["trend"], direction * body["market_return"],
            body["volume_ratio"], abs(plan["entry"] - plan["stop"]) / plan["entry"], plan["rr1"]]


def predict(model: dict, body: dict, plan: dict) -> tuple[float, float]:
    vector = np.r_[1, (features(body, plan) - np.array(model["center"])) / np.array(model["scale"])]
    raw = vector @ model["logistic"]
    intercept, slope = model["calibration"]
    return float(sigmoid(intercept + slope * raw)), float(vector @ model["linear"])


def bucket(p: float, rr: float) -> str:
    return f"{min(int(p * 5), 4)}/{int(rr >= 2)}"


def assess(body: dict, trial: dict) -> list[dict]:
    estimates = []
    for plan in body["candidates"]:
        probability, expected = predict(trial["model"], body, plan)
        band = trial["model"]["bands"].get(bucket(probability, plan["rr1"]))
        if band and band["stress_interval"][0] > 0 and expected > 0:
            estimates.append({"plan": plan, "probability": probability, "expected_net_r": expected,
                              **band})
    return sorted(estimates, key=lambda item: (-item["stress_mean"], -item["expected_net_r"]))


def score(body: dict, trial: dict | None) -> dict:
    context = body["context"]
    if not trial or trial["status"] != "paper_evaluation":
        return {"status": "inconclusive" if trial else "collecting", "context": context,
                "trial": trial["id"] if trial else None}
    selected = assess(body, trial)
    if not selected:
        return {"status": "abstain", "reason": "no_setup_with_positive_cost_adjusted_evidence",
                "trial": trial["id"], "context": context}
    return {"status": "paper", "trial": trial["id"], "context": context, **selected[0]}


def choose_folds(rows: Iterable[dict]) -> list[list[dict]]:
    # Reserve a full non-overlapping observation and warmup window for each fold.
    folds: list[list[dict]] = [[]]
    before, independent_after = 0, 0
    labels: set[bool] = set()
    for row in rows:
        data, outcome = row["data"], row["outcome"]
        if not data["candidates"] or data["first_at"] < before or row["close_at"] < independent_after:
            continue
        valid = [i for i, arm in enumerate(outcome["candidates"]) if arm["acted"] and not arm["ambiguous"]
                 and arm["funding_r"] is not None]
        if not valid:
            continue
        # One observation per close, with target index picked independently of its outcome.
        index = int(data["packet_hash"][:8], 16) % len(data["candidates"])
        if index not in valid:
            continue
        arm = outcome["candidates"][index]
        labels.add(arm["exit"] == "tp")
        folds[-1].append(row | {"index": index, "plan": data["candidates"][index], "label": arm})
        independent_after = row["settled_at"]
        if len(folds[-1]) >= FOLD_MINIMUMS[len(folds) - 1] and (len(labels) == 2 or len(folds) == 3):
            if len(folds) == 3:
                break
            before = independent_after + EMBARGO_MS
            labels.clear()
            folds.append([])
    return folds


def build_model(folds: list[list[dict]]) -> dict | None:
    fit, calibration, _ = folds
    x = np.array([features(row["data"], row["plan"]) for row in fit])
    center, scale = x.mean(axis=0), np.maximum(x.std(axis=0), 1e-8)
    x = (x - center) / scale
    y = np.array([row["label"]["exit"] == "tp" for row in fit], dtype=float)
    logistic = fit_logistic(x, y, 1.0)
    design = np.column_stack((np.ones(len(x)), x))
    linear = np.linalg.solve(design.T @ design + np.diag([0.0, *([1.0] * x.shape[1])]),
                             design.T @ [row["label"]["net_r"] for row in fit])
    cx = (np.array([features(row["data"], row["plan"]) for row in calibration]) - center) / scale
    calibrator = fit_logistic((logistic[0] + cx @ logistic[1:])[:, None],
                              np.array([row["label"]["exit"] == "tp" for row in calibration]), 1.0)
    if calibrator[1] <= 0:
        return None
    model = {"center": center.tolist(), "scale": scale.tolist(), "logistic": logistic.tolist(),
             "linear": linear.tolist(), "calibration": calibrator.tolist(), "base": float((1 + y.sum()) / (len(y) + 2))}
    bands = defaultdict(list)
    for row in calibration:
        probability, _ = predict(model, row["data"], row["plan"])
        bands[bucket(probability, row["plan"]["rr1"])].append(row["label"])
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    model["bands"] = {}
    for key, samples in bands.items():
        n = len(samples)
        wins = sum(arm["exit"] == "tp" for arm in samples)
        if n < MIN_SAMPLES or min(wins, n - wins) < 2:
            continue
        stress = np.array([arm["stress_r"] for arm in samples])
        simulated = rng.choice(stress, size=(2000, n)).mean(axis=1)
        model["bands"][key] = {"sample_count": n, "probability_interval": wilson(wins, n),
                               "stress_mean": float(stress.mean()),
                               "stress_interval": np.quantile(simulated, [0.025, 0.975]).tolist()}
    return model


def paired_validation(rows: Iterable[dict], model: dict, after: int) -> Iterable[tuple[dict, dict, dict]]:
    independent_after = after
    for row in rows:
        data, outcomes = row["data"], row["outcome"]
        if (data["first_at"] < after or row["close_at"] < independent_after
                or data["context"].get("status") == "analysis_unavailable"):
            continue
        picked = assess(data, {"model": model})
        champion = outcomes["champion"]
        challenger = (outcomes["candidates"][data["candidates"].index(picked[0]["plan"])]
                      if picked else outcomes["cash"])
        if any(arm.get("ambiguous") or arm.get("funding_r") is None for arm in (champion, challenger)):
            continue
        independent_after = row["settled_at"]
        yield row, champion, challenger


def evaluate(folds: list[list[dict]], model: dict, opportunities: Iterable[tuple[dict, dict, dict]]) -> dict:
    rows = folds[-1]
    p = np.array([predict(model, row["data"], row["plan"])[0] for row in rows])
    y = np.array([row["label"]["exit"] == "tp" for row in rows])
    stats = validation_metrics(y, p, model["base"], [{"at": row["close_at"]} for row in rows])
    stats["point_brier"] = float(np.mean((p - y) ** 2))
    stats["base_brier"] = float(np.mean((model["base"] - y) ** 2))
    comparison = []
    dates = []
    for row, champion, challenger in opportunities:
        comparison.append((champion["net_r"], challenger["net_r"], champion["stress_r"], challenger["stress_r"], challenger["acted"]))
        dates.append(row["close_at"] // DAY_MS)
    if comparison:
        values = np.array(comparison)
        equity = np.cumprod(np.vstack((np.ones(2), 1 + 0.005 * values[:, :2])), axis=0)
        drawdown = (1 - equity / np.maximum.accumulate(equity, axis=0)).max(axis=0)
        days = np.array(dates) - dates[0]
        n_days = days[-1] + 1
        daily = np.bincount(days, weights=values[:, 1] - values[:, 0], minlength=n_days)
        volume = np.bincount(days, minlength=n_days)
        rng = np.random.default_rng(BOOTSTRAP_SEED)
        deltas = []
        if len(set(dates)) >= MIN_SAMPLES:
            for _ in range(2000):
                starts = rng.integers(0, n_days, (n_days + BLOCK_DAYS - 1) // BLOCK_DAYS)
                draw = ((starts[:, None] + np.arange(BLOCK_DAYS)) % n_days).ravel()[:n_days]
                if volume[draw].sum():
                    deltas.append(daily[draw].sum() / volume[draw].sum())
        stats.update(pairs=len(values), net_r=values[:, :2].mean(axis=0).tolist(),
                     stress_r=values[:, 2:4].mean(axis=0).tolist(), drawdown=drawdown.tolist(),
                     abstention=float(1 - values[:, 4].mean()),
                     paired_delta_95=np.quantile(deltas, [0.025, 0.975]).tolist() if deltas else None)
    return stats


def settled_records(db: Connection, study: str, symbol: str, after: int, before: int) -> Generator[dict]:
    with closing(db.execute("""SELECT close_at,settled_at,data,outcome FROM quant_observations
        WHERE study=? AND symbol=? AND detail='on_time' AND close_at>=? AND settled_at<=?
        ORDER BY close_at""", (study, symbol, after, before))) as cursor:
        for row in cursor:
            yield dict(row) | {"data": decode(row["data"]), "outcome": decode(row["outcome"])}


def fit_ready(studies: QuantStudies, now: int) -> None:
    with studies.connect() as db:
        scopes = db.execute("""SELECT o.study,o.symbol FROM quant_observations o LEFT JOIN quant_trials t
            ON o.study=t.study AND o.symbol=t.symbol WHERE t.id IS NULL AND o.settled_at IS NOT NULL
            AND o.detail='on_time' GROUP BY o.study,o.symbol ORDER BY o.study,o.symbol""").fetchall()
        for study, symbol in scopes:
            with closing(settled_records(db, study, symbol, 0, now)) as records:
                folds = choose_folds(records)
            counts = [len(fold) for fold in folds]
            counts.extend([0] * (len(FOLD_MINIMUMS) - len(counts)))
            if any(actual < minimum for actual, minimum in zip(counts, FOLD_MINIMUMS, strict=True)):
                db.execute("""INSERT INTO quant_progress VALUES (?,?,?) ON CONFLICT(study,symbol) DO UPDATE
                    SET counts=excluded.counts WHERE quant_progress.counts<>excluded.counts""",
                    (study, symbol, record_json.dumps(counts)))
                db.commit()
                continue
            model = build_model(folds)
            start_validation = folds[1][-1]["settled_at"] + EMBARGO_MS
            end_validation = folds[2][-1]["settled_at"]
            with closing(settled_records(db, study, symbol, start_validation, end_validation)) as records:
                opportunities = list(paired_validation(records, model, start_validation)) if model else []
            manifest: dict[str, Any] = {"protocol": PROTOCOL, "evaluation": EVALUATION_PROTOCOL,
                "study": study, "symbol": symbol, "validation_window": [start_validation, end_validation],
                "paired_inputs": [json_sha256([row["data"], row["outcome"]]) for row, _, _ in opportunities],
                "inputs": [[(r["close_at"], r["settled_at"], json_sha256([r["data"], r["outcome"]])) for r in fold]
                           for fold in folds]}
            id_ = json_sha256(manifest)
            validation = evaluate(folds, model, opportunities) if model else None
            eligible = (model and validation and model["bands"] and validation["point_brier"] < validation["base_brier"]
                        and validation.get("pairs", 0) >= MIN_SAMPLES and validation["stress_r"][1] > max(0, validation["stress_r"][0])
                      and (validation.get("paired_delta_95") or [0])[0] > 0
                      and validation["drawdown"][1] <= validation["drawdown"][0])
            result = {"id": id_, "counts": counts, "status": "paper_evaluation" if eligible else "inconclusive",
                      "validation": validation, "model": model}
            db.execute("INSERT OR IGNORE INTO quant_trials VALUES (?,?,?,?,?,?)",
                       (id_, study, symbol, now, record_json.dumps(manifest), record_json.dumps(result)))
            break
