"""Project local archive receipts and offline model reports for Learning."""

import json
import re
from pathlib import Path

from ..market_scope import MARKETS
from ..timeframes import Timeframe

SYMBOLS = tuple(market["symbol"].split(":", 1)[0].replace("/", "") for market in MARKETS)
RETURN_MODELS = ("ridge", "arima", "kalman", "gbdt", "hmm", "pca_factor", "var")


def read(path: Path) -> dict:
    try:
        data = json.loads(path.read_bytes())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def research_summary(root: Path) -> dict:
    manifest = read(root / "coverage-1m.json")
    coverage = []
    for symbol in SYMBOLS:
        entry = manifest.get(symbol, {})
        receipts = entry.get("receipts", [])
        if not receipts:
            continue
        coverage.append({"symbol": symbol, "archives": len(receipts),
                         "first": min(row["first"] for row in receipts), "last": max(row["last"] for row in receipts),
                         "candles": {tf.value: sum(row["counts"].get(tf.value, 0) for row in receipts) for tf in Timeframe},
                         "missing_minutes": sum(row["missing_source_bars"] for row in receipts),
                         "unavailable_periods": entry.get("unavailable", [])})

    paths = [path for path in root.glob("forecast-*.json") if re.fullmatch(r"forecast-[0-9a-f]{64}\.json", path.name)]
    try:
        latest = max(paths, key=lambda path: path.stat().st_mtime_ns, default=None)
    except OSError:
        latest = None
    report = read(latest) if latest else {}
    forecasts = []
    for symbol in SYMBOLS:
        for tf, row in report.get("markets", {}).get(symbol, {}).items():
            models = row.get("models", {})
            baseline = models.get("zero_return", {}).get("mae")
            lower_error = [name for name in RETURN_MODELS if baseline is not None
                           and models.get(name, {}).get("mae", baseline) < baseline]
            forecasts.append({"symbol": symbol, "timeframe": tf, "status": row["status"],
                              "bars": row.get("bars", row.get("n", 0) + 1), "lower_error": lower_error,
                              "har_rv": row.get("har_rv")})
    return {"coverage": coverage, "forecasts": forecasts, "report": latest.stem[9:] if latest and report else None}
