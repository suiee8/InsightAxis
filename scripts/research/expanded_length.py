"""Paired two-year versus expanding history test, after the main screen."""

import json
from collections import defaultdict
from datetime import date

import numpy as np
from expanded_audit import close, read_csv
from expanded_history import CRYPTO, METALS, UNTIL
from expanded_inputs import RECENT, TF
from expanded_models import (
    PREDICTIONS,
    TEST_YEARS,
    learnable,
    read_panel,
    stack,
    train,
)
from expanded_scores import STUDY, account, execute, prediction, signals, summary, write
from quant_archive import DAY, epoch

MODELS = ("ridge", "boost")


def compare_scope(symbol, tf, existing):
    metal = symbol in METALS
    sides = ("long", "short") if metal else ("long",)
    source = "dukascopy" if metal else "binance"
    audit = json.loads((PREDICTIONS / f"{symbol}-{tf}.json").read_bytes())
    previous = {}
    for year in range(2018, 2026):
        p, _ = read_panel(source, symbol, tf, year)
        previous[year] = {side: learnable(p, side) for side in sides}
    portfolios = defaultdict(account)
    for year in TEST_YEARS:
        if year == 2026:
            portfolios.clear()
        as_of = UNTIL if year == 2026 else date(year, 1, 1)
        cutoff = epoch(as_of)
        group, sha = read_panel(RECENT if year == 2026 else source, symbol, tf, year)
        model = {"expanding": {}, "two_years": {}}
        examples = defaultdict(int)
        errors = defaultdict(float)
        correct = defaultdict(int)
        n = 0
        for side in sides:
            full = prediction(group, sha, symbol, tf, side, year, audit)
            proof = audit[f"{symbol}-{tf}-{side}-{year}"]
            model["expanding"][side] = {name: full[name] for name in MODELS}
            recent = stack(
                [
                    part[side]
                    for y, part in previous.items()
                    if as_of.year - 2 <= y < year
                ]
            )
            mask = recent["t"] >= cutoff - 730 * DAY
            fitted, check = train(
                {k: v[mask] for k, v in recent.items()}, cutoff, group["x"]
            )
            for key in [
                "cutoff",
                "calibration",
                "first_calibration_decision",
                "last_calibration_outcome",
            ]:
                if check[key] != proof[key]:
                    raise ValueError("Calibration period changed")
            if (
                check["train"] > proof["train"]
                or check["first_decision"] < cutoff - 730 * DAY
            ):
                raise ValueError("Bad length check")
            if check["train"] == proof["train"]:
                for name in MODELS:
                    np.testing.assert_allclose(fitted[name], full[name], atol=1e-10)
            model["two_years"][side] = fitted
            examples["expanding"] += proof["train"]
            examples["two_years"] += check["train"]
            clean = learnable(group, side)
            loc = np.searchsorted(group["t"], clean["t"])
            obs = clean["win"]
            n += len(obs)
            for mode, forecasts in model.items():
                for name in MODELS:
                    p = forecasts[side][name][loc, 1]
                    if not np.isfinite(p).all() or np.any((p < 0) | (p > 1)):
                        raise ValueError("Invalid probabilities")
                    errors[mode, name] += float(np.square(obs - p).sum())
                    correct[mode, name] += int(((p >= 0.5) == obs).sum())
        for mode, forecasts in model.items():
            for name, signal, scores in signals(group, forecasts):
                if name not in MODELS:
                    continue
                records = execute(group, name, signal, scores, portfolios[mode, name])
                result = summary(records)
                if mode == "expanding":
                    actual = existing[symbol, tf, str(year), name]
                    for key in ("trades", "net_pct", "stress_pct"):
                        close(float(actual[key]), result[key])
                yield {
                    "symbol": symbol,
                    "tf": tf,
                    "year": year,
                    "model": name,
                    "history": mode,
                    "trained": examples[mode],
                    "scored": n,
                    "brier": errors[mode, name] / n,
                    "win_classification_pct": 100 * correct[mode, name] / n,
                    "trades": result["trades"],
                    "net_pct": result["net_pct"],
                    "stress_pct": result["stress_pct"],
                }


if __name__ == "__main__":
    ref = {
        (r["symbol"], r["tf"], r["year"], r["policy"]): r
        for r in read_csv(STUDY / "years.csv")
    }
    rows = []
    for s in CRYPTO + METALS:
        for frame in TF if s in METALS else TF[1:]:
            rows.extend(compare_scope(s, frame, ref))
            print(s, frame, len(rows), flush=True)
    write(STUDY / "length.csv", rows)
