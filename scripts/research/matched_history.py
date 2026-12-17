"""Compare recent per-market return fits on identical verified UTC windows."""

import argparse
import json
import math
from datetime import UTC, date, datetime, timedelta

import numpy as np
from calibration_data import MARKETS, METALS_START
from quant_archive import DAY, INTERVALS, ROOT, aggregate, epoch, load, periods

STEP = INTERVALS["15m"]


def reconcile(minutes, native, start, end):
    """Reject incomplete or conflicting inputs. Opening differences are disclosed."""
    if len(minutes) * 60000 != end - start or len(native) * STEP != end - start:
        raise ValueError("Incomplete partition")
    differences = []
    for i, (a, b) in enumerate(
        zip(aggregate(minutes, 60000, STEP), native, strict=True)
    ):
        if (
            a[0] != start + i * STEP
            or a[0] != b[0]
            or a[2:5] != b[2:5]
            or any(
                not math.isclose(a[j], b[j], rel_tol=1e-10, abs_tol=1e-8)
                for j in (5, 6)
            )
        ):
            raise ValueError(f"Conflicting candles at {b[0]}")
        if a[1] != b[1]:
            differences.append([b[0], a[1], b[1]])
    return differences


def inputs(symbol, until):
    manifests = {}
    for tf in ("1m", "15m"):
        entry = json.loads((ROOT / f"coverage-{tf}.json").read_bytes())[symbol]
        manifests[tf] = {r["period"]: r["sha256"] for r in entry["receipts"]}
    closes, differences, sources = [], [], []
    for period in periods(symbol, until):
        if period[2] < METALS_START:
            continue
        rows = {}
        for tf, receipts in manifests.items():
            sha, rows[tf], rejected = load(symbol, tf, period, download=False)
            if rejected or sha != receipts.get(period[1]):
                raise ValueError(f"Unverified {symbol} {tf} {period[1]}")
            sources.append(sha)
        differences.extend(
            reconcile(rows["1m"], rows["15m"], epoch(period[2]), epoch(period[3]))
        )
        closes.extend(r[4] for r in rows["15m"])
    return closes, differences, sources


def compare(closes):
    # Same five lagged percentage returns and ridge penalty as quant_forecasts.
    returns = 100 * np.diff(np.log(closes))
    windows = np.lib.stride_tricks.sliding_window_view(returns, 6)
    x, y = windows[:, :5], windows[:, 5]
    day = DAY // STEP
    test = len(y) - 7 * day
    fit = test - 7 * day
    shorter = fit - 5 * day
    if shorter < 7 * day:
        raise ValueError("Need seven training days before extending the fit")

    def error(n):
        center = x[:n].mean(axis=0)
        a = x[:n] - center
        mean = y[:n].mean()
        weights = np.linalg.solve(a.T @ a + np.eye(5), a.T @ (y[:n] - mean))
        prediction = mean + (x[test:] - center) @ weights
        return float(100 * np.mean(abs(prediction - y[test:])))

    return {
        "training_rows": [shorter, fit],
        "test_rows": len(y) - test,
        "mae_bp": {
            "shorter": error(shorter),
            "extended": error(fit),
            "zero_return": float(100 * np.mean(abs(y[test:]))),
        },
    }


def audit(until):
    if not METALS_START + timedelta(days=27) <= until <= datetime.now(UTC).date():
        raise ValueError("Require at least 27 eligible closed UTC days")
    report = {"from": str(METALS_START), "until_exclusive": str(until), "markets": {}}
    for symbol in MARKETS:
        closes, differences, sources = inputs(symbol, until)
        report["markets"][symbol] = compare(closes) | {
            "open_differences": differences,
            "sources": sources,
        }
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--until", type=date.fromisoformat, required=True, help="Exclusive UTC cutoff"
    )
    result = audit(parser.parse_args().until)
    path = ROOT / ("matched-" + result["until_exclusive"] + ".json")
    path.write_text(json.dumps(result, indent=2, allow_nan=False), encoding="utf-8")
    for name, row in result["markets"].items():
        print(name, row["mae_bp"], len(row["open_differences"]))
