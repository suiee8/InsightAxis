"""Run the frozen Phase 10 trials on train and validation only."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sqlite3
import subprocess
import sys
from collections import Counter
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from archive_inputs import (
    HOLDOUT,
    TRAIN,
    VALIDATION,
    validated_input,
)
from metrics import (
    SEED,
    cscv,
    daily_sharpe,
    dsr,
    paired_daily_interval,
    sharpe_variance,
    summarize,
)
from simulation import (
    DAY,
    FEE,
    SLIPPAGE,
    CandleSeries,
    Costs,
    Plan,
    Result,
    Variant,
    benchmark_plans,
    date_label,
    filtered_plans,
    funding_per_bar,
    momentum_portfolio,
    regime_series,
    sleeves,
)

REPO = Path(__file__).resolve().parents[2]
PROTOCOL = REPO / "docs/EVIDENCE-PROTOCOL.md"
REGISTER = REPO / "docs/EVIDENCE-TRIALS.csv"
ATTEMPTS = REPO / "docs/EVIDENCE-ATTEMPTS.csv"
FINGERPRINT_SOURCE = REPO / "data/evidence/development/trial-run.json"
SEGMENTS = {"train": (TRAIN, VALIDATION), "validation": (VALIDATION, HOLDOUT)}
COSTS = {
    "base": Costs(),
    "half": Costs(0.5),
    "double": Costs(2),
    "triple": Costs(3),
    "target_first": Costs(target_first=True),
}
REGIMES = ("bull", "bear", "sideways", "unavailable")
DECLARED = 21
MAX_UNIQUE_FINGERPRINTS = 30


def write_json(path: Path, value: object) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, allow_nan=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def digest(obj: object) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True).encode()).hexdigest()


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], cwd=REPO, text=True).strip()


def read_grid() -> list[Variant]:
    with REGISTER.open(encoding="utf-8", newline="") as stream:
        entries = list(csv.DictReader(stream))
    variants = [
        Variant(*(r[k] for k in ("id", "family", "timeframe", "rule"))) for r in entries
    ]
    if len(variants) != DECLARED or len({v.id for v in variants}) != DECLARED:
        raise ValueError(
            "the frozen trial register must have exactly 21 unique configurations"
        )
    return variants


def check_trial_budget(
    planned: Sequence[Variant],
    run_id: str,
    *,
    attempts_path: Path | None = None,
    register_path: Path | None = None,
) -> None:
    attempts_path = ATTEMPTS if attempts_path is None else attempts_path
    register_path = REGISTER if register_path is None else register_path
    with register_path.open(encoding="utf-8", newline="") as stream:
        registered_rows = list(csv.DictReader(stream))
    registered = {
        row["id"]: {
            "family": row["family"],
            "timeframe": row["timeframe"],
            "rule": row["rule"],
            "fingerprint": row["fingerprint"],
        }
        for row in registered_rows
    }
    if (
        len(registered) != DECLARED
        or len({row["fingerprint"] for row in registered.values()}) != DECLARED
    ):
        raise ValueError("frozen register must contain 21 unique fingerprints")
    if len(registered) > MAX_UNIQUE_FINGERPRINTS:
        raise ValueError(
            f"{len(registered)} unique fingerprints exceed the "
            f"{MAX_UNIQUE_FINGERPRINTS}-variant cap"
        )

    planned_by_id = {variant.id: variant for variant in planned}
    unregistered = sorted(set(planned_by_id) - set(registered))
    if unregistered:
        raise ValueError(f"new or unregistered variants are not allowed: {unregistered}")
    if (
        len(planned) != DECLARED
        or len(planned_by_id) != DECLARED
        or set(planned_by_id) != set(registered)
    ):
        raise ValueError("A1 rerun must contain exactly the 21 frozen configurations")
    for trial_id, variant in planned_by_id.items():
        expected = registered[trial_id]
        if (
            variant.family != expected["family"]
            or variant.timeframe != expected["timeframe"]
            or variant.rule != expected["rule"]
        ):
            raise ValueError(f"configuration {trial_id} differs from the frozen register")

    with attempts_path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    keys = {(row.get("run_id"), row.get("trial_id")) for row in rows}
    if len(keys) != len(rows) or any(
        not row.get("run_id") or not row.get("trial_id") or not row.get("fingerprint")
        for row in rows
    ):
        raise ValueError(
            "trial-attempt ledger contains duplicate or incomplete entries"
        )
    if not run_id or run_id in {row["run_id"] for row in rows}:
        raise ValueError(
            "A1 rerun requires a non-empty run ID that has not been used before"
        )
    attempts_by_trial: Counter[str] = Counter()
    existing_fingerprints = set()
    for row in rows:
        trial_id = row["trial_id"]
        expected = registered.get(trial_id)
        if expected is None or row["fingerprint"] != expected["fingerprint"]:
            raise ValueError(
                f"attempt ledger contains a new or mismatched fingerprint for {trial_id}"
            )
        attempts_by_trial[trial_id] += 1
        existing_fingerprints.add(row["fingerprint"])
    if len(existing_fingerprints) > MAX_UNIQUE_FINGERPRINTS:
        raise ValueError(
            f"{len(existing_fingerprints)} unique fingerprints exceed the "
            f"{MAX_UNIQUE_FINGERPRINTS}-variant cap"
        )
    for trial_id in registered:
        count = attempts_by_trial[trial_id]
        if count == 0:
            raise ValueError(
                f"A1 rerun requires the reported baseline attempt for {trial_id}"
            )
        if count != 1:
            raise ValueError(
                f"third attempts are not allowed; {trial_id} already has {count} attempts"
            )


def market_rows(series: CandleSeries) -> list[dict]:
    return [
        {
            "t": int(t),
            "o": o,
            "h": h,
            "l": low,
            "c": c,
            "v": v,
            "bv": bv,
            "closed": True,
        }
        for t, o, h, low, c, v, bv in zip(
            series.ts,
            series.o,
            series.h,
            series.low,
            series.c,
            series.v,
            series.bv,
            strict=True,
        )
    ]


def base_engine_plans(
    series: CandleSeries,
    daily: CandleSeries,
    output: Path,
) -> tuple[str, dict[int, Plan]]:
    key = f"{series.market}-{series.symbol}-{series.timeframe}"
    cached = output / "decisions" / f"{key}.json"
    cached.parent.mkdir(exist_ok=True)
    if cached.exists():
        results = json.loads(cached.read_text(encoding="utf-8"))
    else:
        bridge = output / "engine.mjs"
        if not bridge.exists():
            subprocess.run(
                ["node", "scripts/evidence/build_engine.mjs", str(bridge)],
                cwd=REPO,
                check=True,
            )
        request = {
            "symbol": series.symbol,
            "market": series.market,
            "timeframe": series.timeframe,
            "bars": market_rows(series),
            "daily": market_rows(daily),
            "start": TRAIN,
            "end": HOLDOUT,
        }
        print(f"Computing engine-only decisions for {key}", flush=True)
        worker = subprocess.run(
            ["node", str(bridge)],
            cwd=REPO,
            input=json.dumps(request, allow_nan=False),
            text=True,
            stdout=subprocess.PIPE,
            check=True,
        )
        results = [json.loads(row) for row in worker.stdout.splitlines()]
        write_json(cached, results)
    version = results[0]["engine"]
    plans = {}
    for row in results[1:]:
        close = row.pop("close")
        if not TRAIN <= close < HOLDOUT or close in plans:
            raise ValueError(
                "engine decision outside registry window or duplicate decision"
            )
        plans[close] = Plan(**row)
    return version, plans


def results_for_segment(
    result: Result, regimes: np.ndarray, start: int, end: int
) -> dict:
    a, b = start // DAY, end // DAY
    by_instrument = {
        name: summarize(
            [t for t in result.trades if t.instrument == name], returns, a, b
        )
        for name, returns in result.contributions.items()
    }
    asset_returns: dict[str, np.ndarray] = {}
    for instrument, changes in result.contributions.items():
        symbol = instrument.split(":", 1)[1]
        if symbol not in asset_returns:
            asset_returns[symbol] = changes.copy()
        else:
            asset_returns[symbol] += changes
    by_asset = {
        symbol: summarize(
            [t for t in result.trades if t.instrument.split(":", 1)[1] == symbol],
            changes,
            a,
            b,
        )
        for symbol, changes in asset_returns.items()
    }
    by_regime = {
        regime: summarize(
            [t for t in result.trades if regimes[t.entry_day - a] == regime],
            result.returns[regimes == regime],
            a,
            b,
        )
        for regime in REGIMES
    }
    return {
        **summarize(result.trades, result.returns, a, b),
        "date_start": date_label(a),
        "date_end_exclusive": date_label(b),
        "by_asset": by_asset,
        "by_instrument": by_instrument,
        "by_regime": by_regime,
        "entry_rejections_by_instrument": result.skipped,
        "trade_outcomes": dict(Counter(t.outcome for t in result.trades)),
    }


def folds() -> list[tuple[int, int]]:
    days = (VALIDATION - TRAIN) // DAY
    return [
        (TRAIN + (days * i // 8 + 7) * DAY, TRAIN + days * (i + 1) // 8 * DAY)
        for i in range(8)
    ]


def evaluation_code_sha() -> str:
    names = (
        "archive_inputs.py",
        "binance_import.py",
        "build_engine.mjs",
        "engine_decisions.ts",
        "metrics.py",
        "run_benchmarks.py",
        "simulation.py",
    )
    inputs = [Path(__file__).with_name(name) for name in names]
    for package in ("agent", "indicators", "patterns", "ew-engine"):
        inputs.extend((REPO / "packages" / package / "src").rglob("*.ts"))
    hasher = hashlib.sha256()
    for path in sorted(inputs):
        hasher.update(path.relative_to(REPO).as_posix().encode() + b"\0")
        hasher.update(
            hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).digest()
        )
    return hasher.hexdigest()


def trial_fingerprint(variant: Variant, meta: dict) -> str:
    identity = meta.get("fingerprint_identity", meta)
    return digest(
        {
            **variant.__dict__,
            "evaluation_code_sha256": identity["evaluation_code_sha256"],
            "protocol_sha256": identity["protocol_sha256"],
        }
    )[:16]


def frozen_fingerprint_identity(variants: Sequence[Variant]) -> dict:
    source = json.loads(FINGERPRINT_SOURCE.read_text(encoding="utf-8"))
    source_meta = source["meta"]
    identity = {
        "source_run_id": "windows-0ef1337",
        "code_commit": source_meta["code_commit"],
        "evaluation_code_sha256": source_meta["evaluation_code_sha256"],
        "protocol_sha256": source_meta["protocol_sha256"],
    }
    with REGISTER.open(encoding="utf-8", newline="") as stream:
        registered = {row["id"]: row["fingerprint"] for row in csv.DictReader(stream)}
    for variant in variants:
        expected = registered.get(variant.id)
        original = source["attempted"].get(variant.id, {}).get("fingerprint")
        if (
            expected is None
            or original != expected
            or trial_fingerprint(variant, {"fingerprint_identity": identity}) != expected
        ):
            raise ValueError(
                f"historical fingerprint provenance does not match the frozen register for {variant.id}"
            )
    return identity


def verify_strategy_calculation_sources(commit: str) -> None:
    paths = (
        "scripts/evidence/simulation.py",
        "scripts/evidence/metrics.py",
        "scripts/evidence/build_engine.mjs",
        "scripts/evidence/engine_decisions.ts",
        "packages/agent/src",
        "packages/indicators/src",
        "packages/patterns/src",
        "packages/ew-engine/src",
    )
    completed = subprocess.run(
        ["git", "diff", "--quiet", commit, "--", *paths],
        cwd=REPO,
        check=False,
    )
    if completed.returncode:
        raise ValueError(
            f"strategy calculation sources differ from the registered code commit {commit}"
        )


def load_cached_trial(path: Path, variant: Variant, meta: dict) -> dict:
    result = json.loads(path.read_text(encoding="utf-8"))
    if result.get("id") != variant.id or result.get("fingerprint") != trial_fingerprint(
        variant, meta
    ):
        raise ValueError(
            f"cached result {path} does not match registered trial {variant.id}"
        )
    return result


def run_trial(
    variant: Variant,
    bars: dict,
    costs_by_tf: dict,
    output: Path,
    engine_cache: dict,
    meta: dict,
) -> dict:
    instruments = bars[variant.timeframe]
    exits, plans = {}, {}
    engine = None
    if variant.family == "B1":
        for name, series in instruments.items():
            plans[name], exits[name] = benchmark_plans(series, variant.rule)
    if variant.family == "ENGINE":
        for name, series in instruments.items():
            key = (name, variant.timeframe)
            if key not in engine_cache:
                engine_cache[key] = base_engine_plans(series, bars["1d"][name], output)
            version, raw = engine_cache[key]
            if engine is not None and engine != version:
                raise ValueError("inconsistent underlying engine fingerprints")
            engine = version
            plans[name] = filtered_plans(series, bars["1d"][name], raw, variant.rule)

    def simulation(a: int, b: int, cost: Costs) -> Result:
        if variant.family == "B2":
            return momentum_portfolio(instruments, variant.rule == "iv", a, b, cost)
        return sleeves(
            instruments,
            variant,
            plans,
            exits,
            costs_by_tf[variant.timeframe],
            a,
            b,
            cost,
        )

    series_by_segment = {}
    split_reports = {}
    for label, (a, b) in SEGMENTS.items():
        regime = regime_series(bars["1d"]["spot:BTCUSDT"], a, b)
        checks = {}
        for scenario, cost in COSTS.items():
            result = simulation(a, b, cost)
            checks[scenario] = results_for_segment(result, regime, a, b)
            if scenario == "base":
                series_by_segment[label] = result.returns.tolist()
        split_reports[label] = checks
    fold_returns = [
        simulation(a, b, COSTS["base"]).returns.tolist() for a, b in folds()
    ]
    return {
        "id": variant.id,
        "family": variant.family,
        "fingerprint": trial_fingerprint(variant, meta),
        "agent": engine,
        "metrics": split_reports,
        "daily_nominal_returns": series_by_segment,
        "purged_train_returns": fold_returns,
    }


def selection(results: list[dict]) -> dict:
    portfolios = {
        split: [np.asarray(row["daily_nominal_returns"][split]) for row in results]
        for split in SEGMENTS
    }
    for split, series in portfolios.items():
        variance, valid = sharpe_variance(series)
        for row, returns in zip(results, series, strict=True):
            row["metrics"][split]["base"]["dsr"] = dsr(returns, variance, DECLARED)
            row["metrics"][split]["base"]["dsr_daily_sharpe_variance"] = variance
            row["metrics"][split]["base"]["dsr_valid_trials"] = valid

    b1 = [
        (i, score)
        for i, (row, returns) in enumerate(
            zip(results, portfolios["train"], strict=True)
        )
        if row["family"] == "B1" and (score := daily_sharpe(returns)) is not None
    ]
    b1_reference = max(b1, key=lambda x: x[1])[0] if b1 else None
    b0_reference = next(i for i, row in enumerate(results) if row["family"] == "B0")
    pbo = {}
    for family in ("B1", "B2", "ENGINE", "joint"):
        members = [
            r
            for r in results
            if r["family"] == family or (family == "joint" and r["family"] != "B0")
        ]
        pbo[family] = cscv(
            [
                np.asarray([r["purged_train_returns"][i] for r in members]).T
                for i in range(8)
            ]
        )

    nominees = []
    for row, r in zip(results, portfolios["validation"], strict=True):
        val = row["metrics"]["validation"]["base"]
        train = row["metrics"]["train"]["base"]
        versus_b0 = paired_daily_interval(r, portfolios["validation"][b0_reference])
        versus_b1 = (
            paired_daily_interval(r, portfolios["validation"][b1_reference])
            if b1_reference is not None
            else None
        )
        val["daily_return_difference_95_vs_b0"] = versus_b0
        val["daily_return_difference_95_vs_b1"] = versus_b1
        row["pbo"] = pbo.get(row["family"])
        if (
            versus_b0
            and versus_b1
            and min(versus_b0[0], versus_b1[0]) > 0
            and train["net_return"] > 0
            and val["mean_r"] is not None
            and val["mean_r"] > 0
            and (score := daily_sharpe(r)) is not None
        ):
            nominees.append((row["id"], score))
    joint = [
        np.concatenate(pair)
        for pair in zip(portfolios["train"], portfolios["validation"], strict=True)
    ]
    variance, valid = sharpe_variance(joint)
    return {
        "b1_reference": results[b1_reference]["id"]
        if b1_reference is not None
        else None,
        "candidate": max(nominees, key=lambda x: x[1])[0] if nominees else None,
        "pbo": pbo,
        "frozen_dsr_daily_sharpe_variance": variance,
        "frozen_dsr_valid_trials": valid,
        "holdout": "sealed",
    }


def markdown_report(rows: list[dict], chosen: dict, meta: dict) -> str:
    def value(x: float | None, scale: float = 1) -> str:
        return f"{x * scale:.3f}" if x is not None else "—"

    def ci(x: list[float] | None, scale: float = 1) -> str:
        return f"[{value(x[0], scale)}, {value(x[1], scale)}]" if x is not None else "—"

    lines = [
        "# Phase 10.3 train and validation results",
        "",
        f"Code commit `{meta['code_commit']}`, pre-holdout input SHA-256 `{meta['input_sha256']}`. ",
        f"{len(rows)} distinct configurations. B1 reference `{chosen['b1_reference'] or 'unavailable'}`. ",
        f"Candidate for approval `{chosen['candidate'] or 'none'}`. The final holdout is sealed.",
        "",
        "| Variant | Fingerprint | Split | Trades | Net return % | Mean R (95% CI) | MDE R | Win % (95% CI) | Profit factor | MDD % | Sharpe | DSR | Family PBO | vs B0 bps/day (95% CI) | vs B1 bps/day (95% CI) |",
        "| --- | --- | --- | ---: | ---: | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |",
    ]
    for row in rows:
        for split in SEGMENTS:
            m = row["metrics"][split]["base"]
            lines.append(
                "| "
                + " | ".join(
                    (
                        row["id"],
                        row["fingerprint"],
                        split,
                        str(m["trades"]),
                        value(m["net_return"], 100),
                        f"{value(m['mean_r'])} {ci(m['mean_r_95'])}",
                        value(m["mde_r_80pct"]),
                        f"{value(m['win_rate'], 100)} {ci(m['win_rate_95'], 100)}",
                        value(m["profit_factor"])
                        if m["profit_factor"] is not None
                        else m["profit_factor_reason"],
                        value(m["max_drawdown"], 100),
                        value(m["annualized_sharpe"]),
                        value(m["dsr"]),
                        value(row["pbo"]["pbo"]) if row["pbo"] else "—",
                        ci(m.get("daily_return_difference_95_vs_b0"), 10_000),
                        ci(m.get("daily_return_difference_95_vs_b1"), 10_000),
                    )
                )
                + " |"
            )
    lines += [
        "",
        "Asset, instrument and regime breakdowns and every pre-declared sensitivity are in `results.json`.",
        (
            "Asset return and drawdown columns compound the asset’s daily portfolio contributions. "
            "Low counts make trade-level intervals unstable. Profit factor uses net "
            "realized portfolio currency P&L. Assets may have correlated trades. PBO details give the count of "
            "undefined split scores and the joint-selection result. Trade bootstrap limits are in the protocol."
        ),
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/evidence"))
    parser.add_argument(
        "--output", type=Path, default=Path("data/evidence/development")
    )
    parser.add_argument("--run-id", default="phase10-a1-rerun")
    args = parser.parse_args()
    try:
        variants = read_grid()
        fingerprint_identity = frozen_fingerprint_identity(variants)
        verify_strategy_calculation_sources(fingerprint_identity["code_commit"])
        check_trial_budget(variants, args.run_id)
        bars, funding, input_sha = validated_input(args.root.resolve())
    except (OSError, ValueError) as exc:
        print(
            f"BLOCKED before any trial: {exc}. Final holdout sealed.",
            file=sys.stderr,
            flush=True,
        )
        return 2
    git(
        "diff",
        "--quiet",
        "HEAD",
        "--",
        "scripts/evidence",
        "docs/EVIDENCE*",
        "packages",
        "apps/api",
    )
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    meta = {
        "code_commit": git("rev-parse", "HEAD"),
        "strategy_calculation_commit": fingerprint_identity["code_commit"],
        "a1_protocol_commit": git(
            "rev-parse", "717fa3be94ecd1cb0e18925c9aa40fb95949dd8e"
        ),
        "protocol_sha256": hashlib.sha256(
            PROTOCOL.read_bytes().replace(b"\r\n", b"\n")
        ).hexdigest(),
        "evaluation_code_sha256": evaluation_code_sha(),
        "fingerprint_identity": fingerprint_identity,
        "grid_sha256": hashlib.sha256(REGISTER.read_bytes()).hexdigest(),
        "input_sha256": input_sha,
        "seed": SEED,
        "scenarios": {
            name: {
                "fee_bp": cost.fee * 10000,
                "slippage_bp": SLIPPAGE * cost.multiplier * 10000,
                "target_first": cost.target_first,
            }
            for name, cost in COSTS.items()
        },
        "base_cost_per_side": {"fee_bp": FEE * 10000, "slippage_bp": SLIPPAGE * 10000},
        "declared_trials": DECLARED,
    }
    with REGISTER.open(encoding="utf-8", newline="") as stream:
        fingerprints = {r["id"]: r["fingerprint"] for r in csv.DictReader(stream)}
    if any(fingerprints[v.id] != trial_fingerprint(v, meta) for v in variants):
        raise ValueError(
            "evaluation code or protocol does not match the pre-registered trial fingerprints"
        )
    engine_cache: dict = {}
    funding_arrays = {
        tf: {
            name: funding_per_bar(
                series, *funding.get(name, (np.array([]), np.array([])))
            )
            for name, series in markets.items()
        }
        for tf, markets in bars.items()
    }
    lock = sqlite3.connect(output / "writer.sqlite", timeout=0)
    try:
        lock.execute("BEGIN IMMEDIATE")
        manifest = output / "trial-run.json"
        if manifest.exists():
            previous = json.loads(manifest.read_text(encoding="utf-8"))
            if previous["meta"] != meta:
                raise ValueError(
                    "checkpoint code, protocol, grid or input changed. Preserve the prior trial record."
                )
            state = previous
        else:
            state = {"meta": meta, "attempted": {}}
            write_json(manifest, state)
        results = []
        for variant in variants:
            path = output / f"{variant.id}.json"
            if path.exists():
                result = load_cached_trial(path, variant, meta)
            else:
                state["attempted"].setdefault(
                    variant.id, {"first_start_utc": datetime.now(UTC).isoformat()}
                )
                write_json(manifest, state)
                print(f"Evaluating {variant.id}", flush=True)
                result = run_trial(
                    variant, bars, funding_arrays, output, engine_cache, meta
                )
                write_json(path, result)
            state["attempted"][variant.id]["fingerprint"] = result["fingerprint"]
            write_json(manifest, state)
            results.append(result)
        chosen = selection(results)
        write_json(
            output / "results.json",
            {"meta": meta, "selection": chosen, "trials": results},
        )
        (output / "results.md").write_text(
            markdown_report(results, chosen, meta), encoding="utf-8"
        )
        print(f"Development results saved to {output}", flush=True)
    finally:
        lock.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
