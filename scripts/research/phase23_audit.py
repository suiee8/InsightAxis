"""Reconcile the frozen failure ledger to dated evidence, independently of fit outcomes."""

import json
from collections import Counter
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import numpy as np
from perp_archive import TF, Partition, epoch_ms, plan, validated
from perp_coverage import INTERVALS, aggregate, read, reconcile
from recover_diagnostics import ASSETS, INPUT, PARENT, ROOT, digest, parent, verified


def trailing(months, end, interval):
    """Only count adjacent, accepted partitions ending at the fixed boundary."""
    by_end = {m["end"]: m for m in months}
    current = end
    while str(current) in by_end:
        part = by_end[str(current)]
        if interval not in part["accepted"]:
            break
        start = date.fromisoformat(part["start"])
        if not start < current or (
            start < date(2026, 11, 1) and current > date(2025, 3, 1)
        ):
            raise ValueError("forbidden calendar")
        current = start
    return (end - current).days


DATES = (date(2024, 10, 28), date(2025, 1, 29))


def fetch_days():
    """Only request the explicitly named, whole UTC days via the approved importer."""
    from perp_archive import BUDGET, fetch_pair, save

    used = sum(
        f.stat().st_size
        for d in (ROOT, ROOT.parent / "archives")
        for f in d.rglob("*")
        if f.is_file()
    )
    for asset in ASSETS:
        for day in DATES:
            for tf in TF:
                if used + 8 * 1024**2 > BUDGET:
                    raise OverflowError("archive budget")
                p = Partition(asset, "um", "klines", tf, day, day + timedelta(days=1))
                used += save(p, fetch_pair(p), BUDGET - used)


def audit():
    data = parent()
    manifest = verified(f"inputs-{INPUT}.json", INPUT)
    months = [m for m in manifest if "accepted" in m]
    excluded = Counter(
        r["reason"] for r in data["results"].values() if not r.get("tests")
    )
    outcomes = {}
    for k, s in data["specs"].items():
        symbol = s["symbol"].split("/")[0] + "USDT"
        end = datetime.fromtimestamp(s["validation_end"] / 1000, UTC).date()
        parts = [m for m in months if m["symbol"] == symbol]
        tf = "5m" if s["model"] == "HAR" else s["timeframe"]
        days = trailing(parts, end, tf)
        required = 3 * s["width"]
        result = data["results"][k]
        row = {
            "series": tf,
            "contiguous": days,
            "minimum_oos": required,
            "reason": result["reason"],
        }
        if result.get("tests") and days < required:
            raise ValueError("scored across a gap")
        if (
            result["reason"]
            in (
                "discontinuous OOS calendar",
                "41 days available, 360 minimum",
                "no eligible history",
            )
            and days >= required
        ):
            raise ValueError("stale exclusion")
        outcomes[k] = row

    # Read the original months and the full set of daily reissues for the two
    # affected dates inside the 360-day evaluation window. Never splice bars.
    conflicts = []
    receipts = {}
    for symbol in ASSETS:
        for p in plan(symbol, date(2025, 3, 1), "5m"):
            if p.end <= date(2024, 3, 6):
                continue
            m = next(
                x
                for x in months
                if x["symbol"] == symbol and x["start"] == str(p.start)
            )
            if len(m["accepted"]) == len(TF):
                continue
            monthly = {}
            for tf in TF:
                q = replace(p, interval=tf)
                rec = validated(q)
                if digest(rec) != m["parents"][tf]:
                    raise ValueError("parent changed")
                monthly[tf] = read(q, rec)
            for tf in TF[1:]:
                fine = np.array(list(aggregate(monthly["5m"], 300000, INTERVALS[tf])))
                native = np.array(monthly[tf])
                mismatch = np.column_stack(
                    (
                        fine[:, :5] != native[:, :5],
                        ~np.isclose(fine[:, 5:], native[:, 5:], rtol=1e-10, atol=1e-8),
                    )
                )
                if mismatch.any() != (tf not in m["accepted"]):
                    raise ValueError("reconciliation changed")
                for i in np.flatnonzero(mismatch.any(1)):
                    t = datetime.fromtimestamp(fine[i, 0] / 1000, UTC)
                    conflicts.append(
                        {
                            "symbol": symbol,
                            "tf": tf,
                            "utc": t.isoformat(),
                            "fields": np.array(["ts", "o", "h", "l", "c", "v", "bv"])[
                                mismatch[i]
                            ].tolist(),
                        }
                    )
        for d in DATES:
            daily = {}
            for tf in TF:
                q = Partition(symbol, "um", "klines", tf, d, d + timedelta(days=1))
                rec = validated(q)
                receipts[rec["url"]] = digest(rec)
                daily[tf] = read(q, rec)
                m = next(
                    x
                    for x in months
                    if x["symbol"] == symbol and x["start"] == str(d.replace(day=1))
                )
                month = replace(
                    q, start=d.replace(day=1), end=date.fromisoformat(m["end"])
                )
                values = read(month, validated(month))
                if daily[tf] != [
                    v for v in values if epoch_ms(d) <= v[0] < epoch_ms(q.end)
                ]:
                    raise ValueError("daily revision needs fresh review")
                if tf != "5m" and reconcile(daily["5m"], daily[tf], tf) != (
                    tf in m["accepted"]
                ):
                    raise ValueError("changed daily conflict")
    result = {
        "parent": PARENT,
        "inputs": INPUT,
        "excluded": excluded,
        "opportunities": outcomes,
        "conflicts": conflicts,
        "daily_receipts": receipts,
    }
    (ROOT / f"audit-{digest(result)}.json").write_text(
        json.dumps(result, sort_keys=True)
    )
    print("audit", digest(result), excluded)
    print("mismatches", Counter((r["symbol"], r["tf"]) for r in conflicts))
    print("screen", Counter((r["reason"], r["contiguous"]) for r in outcomes.values()))
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--fetch-days", action="store_true")
    if parser.parse_args().fetch_days:
        fetch_days()
    audit()
