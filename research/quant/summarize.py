"""Export fold-level controls and compound consecutive flat-start folds by instrument."""

import argparse
import csv
import json
import math
from itertools import pairwise
from pathlib import Path


def summary(report):
    folds = report["folds"]
    if len(folds) != 3 or any(a["last"] + 14400000 != b["first"] for a, b in pairwise(folds)):
        raise ValueError("expected three contiguous four-hour periods")
    results = []
    for method in ("legacy", "pair", "pool"):
        for asset in ("BTCUSDT", "ETHUSDT"):
            scores = [f[method]["assets"][asset]["scores"] for f in folds]
            for variant in scores[0]:
                legs = [s[variant] for s in scores]
                change = [s["total_return"] for s in legs]
                results.append(
                    dict(
                        experiment=method,
                        instrument=asset,
                        variant=variant,
                        fold1_return=change[0],
                        fold2_return=change[1],
                        extension_return=change[2],
                        compounded_return=math.prod(1 + x for x in change) - 1,
                        trades=sum(s["trades"] for s in legs),
                        worst_fold_drawdown=max(s["max_drawdown"] for s in legs),
                        mean_close_allocation=(
                            sum(s["mean_close_allocation"] * s["bars"] for s in legs)
                            / sum(s["bars"] for s in legs)
                        )
                        if "mean_close_allocation" in legs[0]
                        else None,
                    )
                )
    return results


def validate(report):
    for fold in report["folds"]:
        for method in ("legacy", "pair", "pool"):
            item = fold[method]
            fit = item["fit"]
            if sum(fit["by_asset"].values()) != fit["rows"]:
                raise ValueError("inconsistent sample counts")
            prior = fit["fit_end"]
            for start, stop, n in fit["parts"].values():
                if not (prior + 14400000 < start <= stop and n > 0):
                    raise ValueError("overlapping labels")
                prior = stop
            if prior != fold["last"] or fit["parts"]["test"][0] != fold["first"]:
                raise ValueError("misaligned evaluation clock")
            if method == "legacy":
                continue
            if item["payoff_fit"]["last_label"] + 14400000 >= fit["parts"]["tune"][0]:
                raise ValueError("late payoff label")
            for asset, stats in item["assets"].items():
                s = stats["scores"]
                if (
                    s["selected"] != s[item["selected"]]
                    or s["ema"] != fold["legacy"]["assets"][asset]["scores"]["ema"]
                ):
                    raise ValueError("selected policy or execution control mismatch")
            for key in ("ema", "constant"):
                logs = [
                    math.log1p(x["scores"]["selected"]["total_return"])
                    - math.log1p(x["scores"][key]["total_return"])
                    for x in item["assets"].values()
                ]
                if not math.isclose(
                    sum(logs) / len(logs), item["paired"][key]["log_difference"], abs_tol=1e-10
                ):
                    raise ValueError("paired growth reconciliation failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    report = json.loads(args.input.read_text(encoding="utf8"))
    validate(report)
    rows = summary(report)
    with args.output.open("w", newline="", encoding="utf8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    main()
