"""Extract only numeric public candle features. Never export a ledger or strategy."""

import argparse
import json
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np
from insightaxis_api.ledger.automation import SYMBOLS, atomic, encode, sha
from phase28_data import DAY, START, epoch, load_day

HOUR = 3_600_000
FEATURES = [
    "last_return",
    "six_hour_return",
    "volatility",
    "range",
    "volume_ratio",
    "taker_imbalance",
]


def examples(doc, symbol, day):
    if doc["symbol"] != symbol or doc["day"] != str(day) or "1h" in doc["gaps"]:
        raise ValueError("unverified hour")
    bars = np.asarray(doc["bars"]["1h"], dtype=float)
    if bars.shape != (24, 7) or not np.isfinite(bars).all():
        raise ValueError("invalid shape or value")
    t, o, h, low, c, volume, buy = bars.T
    if not np.array_equal(t, epoch(day) + np.arange(24) * HOUR):
        raise ValueError("missing or duplicated hour")
    if not (
        (low > 0)
        & (low <= np.minimum(o, c))
        & (h >= np.maximum(o, c))
        & (buy >= 0)
        & (volume >= buy)
    ).all():
        raise ValueError("inconsistent candle")
    rows = []
    # Leave one full hour between the last input close and target open.
    # No window can cross a day that failed verification.
    for i in range(7, 24):
        start, last = i - 7, i - 2
        window = slice(start, last + 1)
        recent = np.log(c[window] / o[window])
        total = volume[window].sum()
        x = [
            recent[-1],
            np.log(c[last] / o[start]),
            recent.std(),
            np.log(h[window].max() / low[window].min()),
            6 * volume[last] / total if total else 0.0,
            2 * buy[window].sum() / total - 1 if total else 0.0,
        ]
        if not np.isfinite(x).all():
            raise ValueError("non-finite features")
        rows.append([int(t[i]), *map(float, x), int(c[i] > o[i])])
    return rows


def collect(end):
    if end <= START:
        raise ValueError("empty date range")
    if end > datetime.now(UTC).date():
        raise ValueError("only closed days are eligible")
    markets = {}
    excluded = []
    receipts = []
    for symbol in SYMBOLS:
        rows = []
        for offset in range(min(90, (end - START).days), 0, -1):
            day = end - DAY * offset
            try:
                doc = load_day(symbol, day)
                if doc is None:
                    raise ValueError("missing receipt")
                sample = examples(doc, symbol, day)
            except (
                ValueError,
                KeyError,
                TypeError,
                OSError,
                EOFError,
                OverflowError,
            ) as exc:
                # Record the exclusion without exposing local paths or payloads.
                excluded.append([symbol, str(day), type(exc).__name__])
                continue
            rows.extend(sample)
            receipts.append([symbol, str(day), sha(encode(doc))])
        markets[symbol] = rows
    return {
        "schema": 1,
        "end_exclusive": str(end),
        "features": FEATURES,
        "markets": markets,
        "excluded": excluded,
        "source_digest": sha(encode(receipts)),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--end", type=date.fromisoformat, required=True, help="Exclusive UTC end date"
    )
    args = parser.parse_args()
    payload = collect(args.end)
    raw = encode(payload)
    path = Path("artifacts/hourly") / (sha(raw) + ".json")
    if not path.exists() or path.read_bytes() != raw:
        atomic(path, raw)
    print(
        json.dumps(
            {
                "path": str(path),
                "excluded": payload["excluded"],
                "samples": {k: len(v) for k, v in payload["markets"].items()},
            }
        )
    )


if __name__ == "__main__":
    main()
