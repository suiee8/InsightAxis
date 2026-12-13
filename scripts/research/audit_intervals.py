"""Reconcile early replay paths and recheck incomplete settlement marks with bounded queries."""

import json
from collections import Counter
from pathlib import Path

import ma1_rest
from interval_replay import (
    CUTOFF,
    EARLY,
    PAIRS,
    ROOT,
    Timeframe,
    compare,
    epoch_ms,
    fingerprint,
    manifest,
)


def recheck(symbol, start, end, events):
    if (
        symbol not in ("BTCUSDT", "ETHUSDT")
        or not epoch_ms(EARLY) <= start < end <= CUTOFF
    ):
        raise ValueError("outside historical recovery window")
    saved = ma1_rest.ROOT
    try:
        ma1_rest.ROOT = ROOT
        rows, receipt = ma1_rest.raw(symbol, "fundingRate", "none", start, end)
    finally:
        ma1_rest.ROOT = saved
    if receipt["status"] != 200 or len(rows) != len(events) or not rows:
        raise ValueError("cannot verify funding events")
    for row, (t, rate, _) in zip(rows, events, strict=True):
        if (
            row["symbol"] != symbol
            or row["fundingTime"] != t
            or float(row["fundingRate"]) != rate
        ):
            raise ValueError("conflicting funding observations")
    return {
        "symbol": symbol,
        "start": start,
        "end": end,
        "count": len(events),
        "receipt": receipt["sha256"],
        "absent_marks": sum(float(r.get("markPrice") or 0) <= 0 for r in rows),
    }


def audit():
    report = json.loads(Path("docs/interval-recovery.json").read_bytes())
    inventories = {
        s: json.loads((ROOT / (s + "-early.json")).read_bytes())
        for s in ("BTCUSDT", "ETHUSDT")
    }
    family, specs = manifest(inventories)
    if fingerprint(family) != fingerprint(report["family"]) or len(
        report["trials"]
    ) != len(PAIRS):
        raise ValueError("unexpected inputs or scope")
    probes = []
    counts = Counter()
    for trial in report["trials"]:
        key = trial["id"]
        spec = specs.pop(key)
        symbol = spec["symbol"]
        result = trial["result"]
        rows = json.loads((ROOT / (key + ".json")).read_bytes())
        if (
            spec != trial["spec"]
            or fingerprint(rows) != result["rows"]
            or len(rows) != result["n"]
        ):
            raise ValueError("changed result")
        tf = Timeframe(spec["timeframe"])
        edges = spec["boundaries"]
        last = 0
        for row in rows:
            t = row["decision_at"]
            end = row["label_available_at"]
            fold = row["fold"]
            if not (
                0 <= fold < 3
                and edges[fold] <= t < end <= edges[fold + 1] <= CUTOFF
                and row["available_at"] == t
                and t >= last
                and end == t + 49 * tf.ms
                and any(
                    lo == row["first_input_at"] and lo + 1000 * tf.ms <= t and end <= hi
                    for lo, hi in result["spans"]
                )
            ):
                raise ValueError("window violation")
            last = end
            if row["arms"][2]["acted"]:
                raise ValueError("unapproved decision")
            if any(a["net_r"] is None for a in row["arms"][:2]):
                start = t + tf.ms
                events = [
                    ev for ev in inventories[symbol]["events"] if start <= ev[0] < end
                ]
                if any(x[2] <= 0 for x in events):
                    probes.append(recheck(symbol, start, end, events))
                    counts["missing_mark"] += 1
                elif any(
                    a.get("exit") in ("tp", "sl")
                    and a["exit_at"] - tf.ms < x[0] < a["exit_at"]
                    for a in row["arms"][:2]
                    for x in events
                ):
                    counts["uncertain_exit_order"] += 1
                else:
                    raise ValueError("unexplained missing pair")
        for name, j in (("diagnostic", 1), ("gated", 2)):
            if compare(rows, edges, j) != result[name]:
                raise ValueError("comparison mismatch")
    Path("docs/interval-funding-checks.json").write_bytes(
        (
            json.dumps(
                {"counts": dict(counts), "probes": probes}, indent=2, sort_keys=True
            )
            + "\n"
        ).encode()
    )
    print(
        counts,
        "missing marks after direct recheck",
        sum(p["absent_marks"] for p in probes),
    )


if __name__ == "__main__":
    audit()
