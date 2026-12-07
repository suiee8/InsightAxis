"""Run the registered daily calibration comparison without changing the live engine."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from insightaxis_api.ledger.resolve import resolve_plan

ROOT = Path("data/four-asset-calibration")
DAY = 86_400_000
CRYPTO = ("BTCUSDT", "ETHUSDT")
ENTRY_RISK = 0.0025
BASE_COST = 0.0012
YEARS = (2022, 2023, 2024)


@dataclass(frozen=True)
class Plan:
    i: int
    confidence: float
    volatility: float
    stop: float
    target: float
    invalidation: float | None

    def features(self) -> tuple[float, float]:
        return self.confidence, self.volatility


@dataclass(frozen=True)
class Outcome:
    last: int
    exit: float


def load_series(market: str) -> tuple[np.ndarray, dict, dict[int, Plan]]:
    entry = json.loads((ROOT / "inventory.json").read_text(encoding="utf-8"))[market]
    raw = (ROOT / f"{market}.json").read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    source = json.loads((ROOT / f"{market}-decisions.json").read_text(encoding="utf-8"))
    if (
        not entry["verified"]
        or entry["normalized_sha256"] != digest
        or source["inputSha256"] != digest
    ):
        raise ValueError(f"Decision inputs are not verified for {market}")
    rows = np.array(json.loads(raw), dtype=float)
    starts = {int(stamp): idx for idx, stamp in enumerate(rows[:, 0])}
    if (
        rows[0, 0] != start_of(2018)
        or rows[-1, 0] + DAY != int(datetime(2025, 3, 1, tzinfo=UTC).timestamp() * 1000)
        or not np.all(np.diff(rows[:, 0]) == DAY)
    ):
        raise ValueError("Unregistered research dates")
    plans = {}
    logs = np.log(rows[:, 4])
    for decision in source["decisions"]:
        p = decision["plan"]
        i = starts.get(int(decision["createdAt"]))
        if i is None or i <= 20 or not p or p["side"] != "long":
            continue
        opening = rows[i, 1]
        stop, target = float(p["stop"]), float(p["target1"])
        if not stop < opening < target:
            continue
        prior = logs[i - 21 : i]
        plans[i] = Plan(
            i,
            float(decision["confidenceScore"]),
            float(np.std(np.diff(prior), ddof=1)),
            stop,
            target,
            p["invalidation"],
        )
    return rows, source, plans


def start_of(year: int) -> int:
    return int(datetime(year, 1, 1, tzinfo=UTC).timestamp() * 1000)


def resolve(rows: np.ndarray, plan: Plan, end: int) -> Outcome | None:
    segment = rows[plan.i : min(plan.i + 48, end)]
    outcome = resolve_plan(
        side="long",
        entry=float(segment[0, 1]),
        stop=plan.stop,
        target1=plan.target,
        invalidation=plan.invalidation,
        created_at=int(segment[0, 0]),
        tf_ms=DAY,
        ts=segment[:, 0],
        o=segment[:, 1],
        h=segment[:, 2],
        low=segment[:, 3],
        c=segment[:, 4],
    )
    if outcome.exit_price is None:
        return None
    return Outcome(plan.i + outcome.bars_seen - 1, outcome.exit_price)


def labels_before(
    rows: np.ndarray, plans: dict[int, Plan], cut: int
) -> list[tuple[Plan, bool]]:
    labels = []
    for i, plan in plans.items():
        if i >= cut:
            break
        result = resolve(rows, plan, cut)
        if result is None or result.last >= cut - 1:
            # The outcome must be known before the next fold's first open.
            continue
        pnl = result.exit * (1 - BASE_COST) - rows[i, 1] * (1 + BASE_COST)
        labels.append((plan, pnl > 0))
    return labels


@dataclass
class Fit:
    mean: np.ndarray
    scale: np.ndarray
    beta: np.ndarray

    def probabilities(self, features: list[tuple[float, float]]) -> np.ndarray:
        z = (np.asarray(features).reshape(-1, 2) - self.mean) / self.scale
        return sigmoid(np.column_stack((np.ones(len(z)), z)) @ self.beta)


def sigmoid(z: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(z, -40, 40)))


def fit_l2(labels: list[tuple[Plan, bool]]) -> Fit:
    y = np.array([label for _, label in labels], dtype=float)
    if len(y) < 30 or np.all(y == y[0]):
        raise ValueError("Insufficient training outcomes")
    x = np.array([plan.features() for plan, _ in labels], dtype=float)
    mean, std = x.mean(axis=0), x.std(axis=0)
    std[std == 0] = 1
    x = np.column_stack((np.ones(len(x)), (x - mean) / std))
    beta = np.zeros(3)
    penalty = np.diag([0.0, 1.0, 1.0])
    for _ in range(50):
        p = sigmoid(x @ beta)
        hessian = (x.T * (p * (1 - p))) @ x + penalty
        change = np.linalg.solve(hessian, x.T @ (p - y) + penalty @ beta)
        beta -= change
        if np.max(np.abs(change)) < 1e-10:
            return Fit(mean, std, beta)
    raise ValueError("Registered logistic fit did not converge")


def simulate(
    rows: np.ndarray, eligible: dict[int, Plan], start: int, end: int, rate: float
):
    cash, qty = 1.0, 0.0
    trades = 0
    active = None
    values = np.ones(end - start)
    for i in range(start, end):
        if active is None and (plan := eligible.get(i)) is not None:
            open_price = float(rows[i, 1])
            active = resolve(rows, plan, end) or Outcome(
                end - 1, float(rows[end - 1, 4])
            )
            all_in = open_price * (1 + rate)
            unit_risk = all_in - plan.stop * (1 - rate)
            qty = min(cash / all_in, cash * ENTRY_RISK / unit_risk)
            cash -= qty * all_in
        if active is not None and active.last == i:
            cash += qty * active.exit * (1 - rate)
            active, qty = None, 0.0
            trades += 1
        values[i - start] = cash + qty * rows[i, 4] * (1 - rate)
    return values / np.r_[1.0, values[:-1]] - 1, trades


def buy_hold(rows: np.ndarray, start: int, end: int, rate: float) -> np.ndarray:
    values = rows[start:end, 4] * (1 - rate) / (rows[start, 1] * (1 + rate))
    return values / np.r_[1.0, values[:-1]] - 1


def performance(returns: np.ndarray, trades: int) -> dict:
    equity = np.r_[1.0, np.cumprod(1 + returns)]
    std = float(np.std(returns, ddof=1))
    return {
        "return": float(equity[-1] - 1),
        "drawdown": float(np.max(1 - equity / np.maximum.accumulate(equity))),
        "sharpe": float(np.mean(returns) / std * np.sqrt(365)) if std else None,
        "trades": trades,
    }


def interval(base: np.ndarray, challenger: np.ndarray) -> list[float]:
    delta = np.log1p(challenger) - np.log1p(base)
    rng = np.random.default_rng(104729)
    blocks = (len(delta) + 27) // 28
    means = np.empty(10_000)
    for j in range(0, 10_000, 250):
        starts = rng.integers(0, len(delta), size=(250, blocks))
        indexes = ((starts[:, :, None] + np.arange(28)) % len(delta)).reshape(250, -1)
        means[j : j + 250] = delta[indexes[:, : len(delta)]].mean(axis=1)
    return np.quantile(means, [0.025, 0.975]).tolist()


def compare(series: dict) -> dict:
    results = {market: {"folds": [], "stress": {}} for market in series}
    aggregate = {
        (market, k): {"base": [], "challenger": [], "hold": [], "n": [0, 0, 0]}
        for market in series
        for k in (1, 2, 3)
    }
    for year in YEARS:
        limits = {
            m: np.searchsorted(rows[:, 0], [start_of(year), start_of(year + 1)])
            for m, (rows, _, _) in series.items()
        }
        training = [
            label
            for m, (rows, _, plans) in series.items()
            for label in labels_before(rows, plans, int(limits[m][0]))
        ]
        fit = fit_l2(training)
        positive = np.mean([label for _, label in training])
        for market, (rows, source, plans) in series.items():
            start, end = (int(i) for i in limits[market])
            test = {i: plan for i, plan in plans.items() if start <= i < end}
            probabilities = dict(
                zip(
                    test,
                    fit.probabilities([p.features() for p in test.values()]),
                    strict=True,
                )
            )
            retain = {i: p for i, p in test.items() if probabilities[i] >= 0.55}
            observed = labels_before(rows, test, end)
            errors = [(probabilities[p.i] - actual) ** 2 for p, actual in observed]
            naive = [(positive - actual) ** 2 for _, actual in observed]
            fold = {
                "year": year,
                "training_labels": len(training),
                "eligible": len(test),
                "accepted": len(retain),
                "brier_n": len(errors),
                "brier": float(np.mean(errors)) if errors else None,
                "base_rate_brier": float(np.mean(naive)) if naive else None,
                "fit": fit.beta.tolist(),
                "stress": {},
            }
            results[market]["folds"].append(fold)
            results[market]["engine_fingerprint"] = source["fingerprint"]
            results[market]["input_sha256"] = source["inputSha256"]
            for k in (1, 2, 3):
                rate = BASE_COST * k
                base, bn = simulate(rows, test, start, end, rate)
                challenger, cn = simulate(rows, retain, start, end, rate)
                hold = buy_hold(rows, start, end, rate)
                fold["stress"][str(k)] = {
                    "base": performance(base, bn),
                    "challenger": performance(challenger, cn),
                    "hold": performance(hold, 1),
                }
                group = aggregate[market, k]
                for key, values in zip(
                    ("base", "challenger", "hold"),
                    (base, challenger, hold),
                    strict=True,
                ):
                    group[key].append(values)
                for i, count in enumerate((bn, cn, 1)):
                    group["n"][i] += count
    for (market, k), group in aggregate.items():
        base, challenger, hold = (
            np.concatenate(group[key]) for key in ("base", "challenger", "hold")
        )
        a, b, c = (
            performance(r, n)
            for r, n in zip((base, challenger, hold), group["n"], strict=True)
        )
        ci = interval(base, challenger)
        meets = (
            b["return"] > a["return"] and b["drawdown"] <= a["drawdown"] and ci[0] > 0
        )
        results[market]["stress"][str(k)] = {
            "base": a,
            "challenger": b,
            "hold": c,
            "paired_daily_log_return_ci": ci,
            "qualifies": k == 2 and min(a["trades"], b["trades"]) >= 30 and meets,
        }
    return results


def main() -> None:
    result = compare({market: load_series(market) for market in CRYPTO})
    (ROOT / "result.json").write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    for market, row in result.items():
        print(market, json.dumps(row["stress"]["2"]))


if __name__ == "__main__":
    main()
