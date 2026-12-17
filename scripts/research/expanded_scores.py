"""Walk-forward portfolios. Decisions never use the current plan outcome."""

import argparse
import csv
import io
import json
from collections import defaultdict, deque

import numpy as np
from expanded_execution import (
    AMBIGUOUS,
    CARRY,
    DRAG,
    END_TIME,
    ENTRY,
    ENTRY_TIME,
    EXIT,
    GAP,
    GROSS,
    NET,
    REASON,
    RULES,
    STOP,
    STRESS,
    TARGET,
    UNCERTAIN,
)
from expanded_history import CRYPTO, METALS, OUT, digest
from expanded_inputs import RECENT, TF
from expanded_models import PREDICTIONS, TEST_YEARS, read_panel
from quant_archive import DAY

STUDY = OUT / "study"
ENGINE = ("engine", "checked", "delayed")


def prediction(panel, sha, symbol, tf, side, year, audit):
    key = f"{symbol}-{tf}-{side}-{year}"
    proof = audit[key]
    raw = (PREDICTIONS / (key + ".npz")).read_bytes()
    if proof["panel"] != sha or digest(raw) != proof["sha256"]:
        raise ValueError("Prediction version mismatch")
    if not (
        proof["last_train_outcome"] + DAY
        < proof["first_calibration_decision"]
        <= proof["last_calibration_outcome"]
        < proof["cutoff"] - DAY
        and proof["cutoff"] <= min(panel["t"])
    ):
        raise ValueError("Invalid training calendar")
    with np.load(io.BytesIO(raw), allow_pickle=False) as data:
        if not np.array_equal(panel["t"], data["t"]):
            raise ValueError("Mismatched predictions")
        values = {k: data[k] for k in data.files if k != "t"}
    r, b = values["ridge"], values["boost"]
    agreement = (r + b) / 2
    agreement[:, 2] = (
        (r[:, 2] > 0) & (b[:, 2] > 0) & (r[:, 0] > 0) & (b[:, 0] > 0)
    ).astype(float)
    return values | {"agreement": agreement, "memory": agreement}


def signals(group, models):
    n = len(group["t"])
    for k, name in enumerate(RULES):
        yield name, np.where(group["active"], group["rules"][:, k], 0), None
    for name in ENGINE:
        if name in group:
            # Direction is part of the frozen proposal. There is no selection by outcome.
            yield name, np.ones(n), None
    for name in models["long"]:
        pred = np.stack([v[name] for v in models.values()], axis=1)
        allowed = (
            (pred[:, :, 0] > 0.03) & (pred[:, :, 1] >= 0.45) & (pred[:, :, 2] == 1)
        )
        edge = np.where(allowed, pred[:, :, 0], -np.inf)
        best = edge.argmax(axis=1)
        sign = np.where(group["active"] & allowed.any(axis=1), 1 - 2 * best, 0)
        yield name, sign, pred[np.arange(n), best]


def execute(group, name, choices, forecast, portfolio):
    """One position per scope. Memory only sees completed, non-overlapping shadow trades."""
    trades = []
    history = portfolio["history"]
    pending = portfolio["pending"]
    for i in np.flatnonzero(choices):
        decision = int(group["t"][i])
        if decision < portfolio["free"]:
            continue
        sign = int(choices[i])
        key = (sign, int(np.sign(group["x"][i, 12])))
        blocked = False
        if name == "memory":
            while pending and pending[0][0] <= decision:
                _, cell, value = pending.popleft()
                history[cell].append(value)
            recent = history[key]
            blocked = (
                len(recent) >= 10
                and sum(recent) < 0
                and sum(v < 0 for v in recent) >= len(recent) * 0.65
            )
        if name in ENGINE:
            result = group[name][i]
            sign = 1 if result[TARGET] > result[STOP] else -1
        else:
            result = group["long" if sign > 0 else "short"][i]
        if not result[ENTRY_TIME]:
            continue
        if name == "memory" and decision >= portfolio["shadow"]:
            ready = int(max(group["ready"][i], result[END_TIME]))
            portfolio["shadow"] = ready
            if not any(result[k] for k in [AMBIGUOUS, GAP, UNCERTAIN]):
                pending.append((ready, key, float(result[NET])))
        if blocked:
            continue
        portfolio["free"] = int(result[END_TIME])
        trades.append(
            {
                "decision": decision,
                "start": int(result[ENTRY_TIME]),
                "end": int(result[END_TIME]),
                "sign": sign,
                "entry": result[ENTRY],
                "exit": result[EXIT],
                "stop": result[STOP],
                "target": result[TARGET],
                "price_return": result[GROSS],
                "friction": result[DRAG],
                "funding": result[CARRY],
                "net": result[NET],
                "stress": result[STRESS],
                "reason": int(result[REASON]),
                "ambiguous": int(result[AMBIGUOUS]),
                "gap": int(result[GAP]),
                "uncertain": int(result[UNCERTAIN]),
                "probability": None if forecast is None else forecast[i, 1],
                "expected_stress_r": None if forecast is None else forecast[i, 0],
            }
        )
    return trades


def account():
    return {
        "free": 0,
        "pending": deque(),
        "shadow": 0,
        "history": defaultdict(lambda: deque(maxlen=30)),
    }


def summary(trades):
    def values(name):
        return np.asarray([r[name] for r in trades], dtype=float)

    net = values("net")
    wealth = np.cumprod(np.r_[1, 1 + net])
    profit = net[net > 0].sum()
    loss = -net[net < 0].sum()
    counted = [x for x in trades if x["probability"] is not None]
    return {
        "trades": len(trades),
        "net_pct": 100 * (wealth[-1] - 1),
        "stress_pct": 100 * (np.prod(1 + values("stress")) - 1),
        "gross_pct": 100 * (np.prod(1 + values("price_return")) - 1),
        "max_closed_drawdown_pct": 100
        * (1 - wealth / np.maximum.accumulate(wealth)).max(),
        "net_win_pct": 100 * (net > 0).mean() if len(net) else None,
        "profit_factor": profit / loss if loss > 0 else None,
        "without_best_three_pct": 100 * (np.prod(1 + np.sort(net)[:-3]) - 1),
        "friction_pct": 100 * (wealth[:-1] @ values("friction")),
        "funding_pct": 100 * (wealth[:-1] @ values("funding")),
        "mean_holding_hours": float((values("end") - values("start")).mean() / 3600000)
        if len(net)
        else None,
        "ambiguous": int(values("ambiguous").sum()),
        "gaps": int(values("gap").sum()),
        "uncertain_funding": int(values("uncertain").sum()),
        "net_brier": np.mean(
            [(x["probability"] - int(x["net"] > 0)) ** 2 for x in counted]
        )
        if counted
        else None,
    }


def simulate(symbol, tf):
    metal = symbol in METALS
    audit = json.loads((PREDICTIONS / f"{symbol}-{tf}.json").read_bytes())
    portfolio = defaultdict(account)
    summaries = []
    logs = {}
    for year in TEST_YEARS:
        if year == 2026:
            portfolio.clear()
        feed = RECENT if year == 2026 else "dukascopy" if metal else "binance"
        group, sha = read_panel(feed, symbol, tf, year)
        models = {
            side: prediction(group, sha, symbol, tf, side, year, audit)
            for side in (("long", "short") if metal else ("long",))
        }
        logs[year] = {}
        for name, choices, forecast in signals(group, models):
            records = execute(group, name, choices, forecast, portfolio[name])
            logs[year][name] = records
            summaries.append(
                {
                    "symbol": symbol,
                    "tf": tf,
                    "year": year,
                    "source": feed,
                    "policy": name,
                    **summary(records),
                }
            )
    STUDY.mkdir(exist_ok=True, parents=True)
    path = STUDY / f"{symbol}-{tf}.json"
    path.write_text(json.dumps(logs, allow_nan=False))
    path.with_suffix(".sha256").write_text(digest(path.read_bytes()))
    return summaries, logs


def screen(logs):
    original = summary(logs[2026]["engine"])
    for name in logs[2020]:
        history = [r for y in range(2020, 2026) for r in logs[y][name]]
        full = [summary(logs[y][name])["net_pct"] for y in range(2020, 2025)]
        short = summary(logs[2025][name])
        recent = summary(logs[2026][name])
        total = summary(history)
        consistent = bool(
            min(full) > 0
            and total["trades"] >= 100
            and total["stress_pct"] > 0
            and short["net_pct"] > 0
        )
        qualified = bool(
            consistent
            and recent["trades"] >= 30
            and recent["stress_pct"] > 0
            and recent["net_pct"] > max(original["net_pct"], 0)
            and not recent["gaps"]
        )
        yield {
            "policy": name,
            "positive_years": sum(float(x) > 0 for x in full),
            "worst_year_pct": min(full),
            "history_trades": len(history),
            "history_net_pct": total["net_pct"],
            "history_stress_pct": total["stress_pct"],
            "history_drawdown_pct": total["max_closed_drawdown_pct"],
            "history_without_best_three_pct": total["without_best_three_pct"],
            "early_2025_pct": short["net_pct"],
            "recent_trades": recent["trades"],
            "recent_net_pct": recent["net_pct"],
            "recent_stress_pct": recent["stress_pct"],
            "consistent_history": consistent,
            "passed_screen": qualified,
        }


def write(path, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--market", choices=["crypto", "metals", "all"], default="all")
    cli.add_argument("--timeframe", choices=TF)
    args = cli.parse_args()
    comparisons = []
    years = []
    for s in (
        CRYPTO
        if args.market == "crypto"
        else METALS
        if args.market == "metals"
        else CRYPTO + METALS
    ):
        for tf in TF if s in METALS else TF[1:]:
            if args.timeframe and args.timeframe != tf:
                continue
            rows, logs = simulate(s, tf)
            years.extend(rows)
            for item in screen(logs):
                comparisons.append({"symbol": s, "tf": tf, **item})
                print(
                    s,
                    tf,
                    item["policy"],
                    item["positive_years"],
                    item["history_trades"],
                    *(
                        round(item[k], 3)
                        for k in (
                            "history_net_pct",
                            "history_stress_pct",
                            "recent_net_pct",
                        )
                    ),
                    flush=True,
                )
    if args.market == "all" and not args.timeframe:
        write(STUDY / "years.csv", years)
        write(STUDY / "screen.csv", comparisons)
