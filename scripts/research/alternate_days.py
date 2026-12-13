"""Diagnostic only. Compare individual exchange days without replacing registered data."""

import json
from dataclasses import replace
from datetime import UTC, date, datetime

import ma1_rest
import numpy as np
from interval_inventory import ROOT, SYMBOLS, check, prices, read, reconcile
from perp_archive import DAY, DENY, Partition, epoch_ms, fetch_pair, save, validated
from quant_archive import INTERVALS, aggregate


def alternate(p):
    check(p)
    if (
        p.symbol not in SYMBOLS[:2]
        or p.end > DENY[0]
        or p.end != p.start + DAY
        or p.dataset != "klines"
        or p.interval not in ("5m", "1d")
    ):
        raise ValueError("expected one early crypto day")
    save(p, fetch_pair(p), 8 * 1024**2)
    receipt = validated(p)
    archive = read(p, receipt) if receipt["status"] == "verified" else []
    rest, checks = ma1_rest.candles(p)
    grid = list(range(epoch_ms(p.start), epoch_ms(p.end), INTERVALS[p.interval]))
    archive, rest = (
        rows if [r[0] for r in rows] == grid else [] for rows in (archive, rest)
    )
    return (
        archive,
        rest,
        [
            receipt.get("source_sha256", receipt["status"]),
            *[r["sha256"] for r in checks],
        ],
    )


def audit(symbol):
    if symbol not in SYMBOLS[:2]:
        raise ValueError("no early metal contract")
    months = json.loads((ROOT / (symbol + "-early.json")).read_bytes())["months"]
    for m in months:
        if "1d" in m["verified"] or not m["fine"]:
            continue
        p = Partition(
            symbol,
            "um",
            "klines",
            "5m",
            date.fromisoformat(m["start"]),
            date.fromisoformat(m["end"]),
        )
        check(p)
        native = replace(p, interval="1d")
        check(native)
        if m["fine"] != (p.end - p.start).days * 288:
            continue
        fine = prices(p, [])
        for row in prices(native, []):
            day = datetime.fromtimestamp(row[0] / 1000, UTC).date()
            if not p.start <= day < p.end:
                raise ValueError("outside month")
            item = replace(p, start=day, end=day + DAY)
            parents = [r for r in fine if row[0] <= r[0] < epoch_ms(item.end)]
            if len(parents) != 288 or reconcile(parents, [row], "1d"):
                continue
            a, b, h = alternate(item)
            c, d, k = alternate(replace(item, interval="1d"))
            merged = next(iter(aggregate(parents, INTERVALS["5m"], INTERVALS["1d"])))
            yield {
                "differences": {
                    key: [x, y]
                    for i, (key, x, y) in enumerate(
                        zip(
                            (
                                "time",
                                "open",
                                "high",
                                "low",
                                "close",
                                "volume",
                                "taker_buy_volume",
                            ),
                            merged,
                            row,
                            strict=True,
                        )
                    )
                    if (
                        x != y if i < 5 else not np.isclose(x, y, rtol=1e-10, atol=1e-8)
                    )
                },
                "archive_parent_matches": bool(np.array_equal(a, parents))
                if a
                else None,
                "rest_parent_matches": bool(np.array_equal(b, parents)) if b else None,
                "symbol": symbol,
                "day": str(day),
                "hashes": {"5m": h, "1d": k},
                "archive_matches_month": bool(
                    np.array_equal(a, parents) and np.array_equal(c, [row])
                )
                if a and c
                else None,
                "rest_matches_archive": bool(
                    a and c and np.array_equal(a, b) and np.array_equal(c, d)
                )
                if a and b and c and d
                else None,
                "archive_reconciles": reconcile(a, c, "1d") if a and c else None,
                "rest_reconciles": reconcile(b, d, "1d") if b and d else None,
            }


if __name__ == "__main__":
    results = [r for symbol in SYMBOLS[:2] for r in audit(symbol)]
    print(json.dumps(results, indent=2))
