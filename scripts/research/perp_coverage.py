"""Build a content-addressed manifest from whitelisted, verified partitions only."""
import argparse
import hashlib
import json
from collections import Counter, defaultdict
from dataclasses import replace
from datetime import date
from pathlib import Path

import numpy as np
import polars as pl

from perp_archive import DENY, ROOT, SYMBOLS, TF, epoch_ms, location, plan, validated
from quant_archive import INTERVALS, aggregate
from insightaxis_api.metals_session import CALENDAR, underlying_off_hours


def fingerprint(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, allow_nan=False).encode()).hexdigest()


def read(p, receipt):
    if receipt["status"] != "verified" or receipt.get("issues"):
        raise ValueError("ineligible partition")
    source = location(p) / "part-00000.parquet"
    data = pl.read_parquet(source, parallel="none")
    if (receipt["shards"] != 1 or len(data) != receipt["rows"]
            or not (data["symbol"] == p.symbol).all() or not (data["market"] == "um").all()
            or not (data["timeframe"] == p.interval).all()):
        raise ValueError("unexpected scope")
    if p.dataset == "klines":
        if not np.array_equal(data["ts"].to_numpy(), np.arange(epoch_ms(p.start), epoch_ms(p.end),
                                                              INTERVALS[p.interval])):
            raise ValueError("incomplete grid")
        return data.select("ts", "o", "h", "l", "c", "v", "bv").rows()
    return data


def reconcile(fine, native, tf):
    rows = list(aggregate(fine, INTERVALS["5m"], INTERVALS[tf]))
    if len(rows) != len(native):
        return False
    a, b = np.asarray(rows), np.asarray(native)
    return np.array_equal(a[:, :5], b[:, :5]) and np.allclose(a[:, 5:], b[:, 5:], rtol=1e-10, atol=1e-8)


def audit(until):
    manifest, coverage, errors = [], defaultdict(Counter), Counter()
    marks = Counter()
    for symbol in SYMBOLS:
        for p in plan(symbol, until, "5m"):
            row = coverage[symbol, p.start.year]
            days = (p.end - p.start).days
            row["days"] += days
            bundle = {}
            for tf in TF:
                item = replace(p, interval=tf)
                receipt = validated(item)
                bundle[tf] = receipt
                if receipt["status"] != "verified":
                    errors[f"{tf} {receipt['status']}"] += 1
            accepted = []
            if bundle["5m"]["status"] == "verified":
                fine = read(p, bundle["5m"])
                for tf in TF:
                    if tf != "5m" and bundle[tf]["status"] == "verified":
                        if not reconcile(fine, read(replace(p, interval=tf), bundle[tf]), tf):
                            errors[f"{tf} native mismatch"] += 1
                            continue
                        row["checks"] += 1
                    row[tf] += days * INTERVALS["1d"] // INTERVALS[tf]
                    accepted.append(tf)
                if symbol in SYMBOLS[2:]:
                    row["off_hours"] += sum(underlying_off_hours(symbol[:-4] + "/USDT:USDT", bar[0])
                                            is True for bar in fine)
            manifest.append(dict(symbol=symbol, start=str(p.start), end=str(p.end), accepted=accepted,
                                 parents={tf: fingerprint(rec) for tf, rec in bundle.items()}))
        for kind in ("fundingRate", "metrics"):
            for p in plan(symbol, until, kind):
                row = coverage[symbol, p.start.year]
                receipt = validated(p)
                status = receipt["status"]
                if status == "verified":
                    row[kind] += receipt["rows"]
                    if kind == "fundingRate":
                        path = location(p) / "marks.json"
                        check = json.loads(path.read_text()) if path.exists() else {}
                        if check and (check["archive"] != receipt["source_sha256"] or
                                      hashlib.sha256(check["raw"].encode()).hexdigest() != check["sha256"]):
                            raise ValueError("mark receipt integrity")
                        marks[check.get("status", "unavailable")] += 1
                        manifest.append(dict(funding=p.key, marks=fingerprint(check)))
                else:
                    row[kind + "_excluded"] += 1
                    errors[f"{kind} {status} " + ",".join(receipt.get("issues", []))] += 1
                manifest.append(dict(key=p.key, end=str(p.end), status=status, digest=fingerprint(receipt)))
    digest = fingerprint(manifest)
    (ROOT / f"inputs-{digest}.json").write_text(json.dumps(manifest, sort_keys=True))
    keys = ["days", *TF, "checks", "fundingRate", "fundingRate_excluded", "metrics", "metrics_excluded", "off_hours"]
    report = [
        "# Phase 23 public archive coverage", "",
        f"Exclusive cutoff {until} UTC. Input manifest SHA-256 `{digest}`. "
        "Binance USD-M perpetuals, 10 bp fee and 2 bp slippage per side for later simulation. "
        "No strategy returns are estimated here.", "",
        f"Excluded [{DENY[0]}, {DENY[1]}) before retrieval for every source. "
        "2019 onward for crypto and November 2026 onward for metals. "
        "No A1 spot exclusions were opened. No cross-product substitution.", "",
        "Days count requested eligible calendar days. The interval columns count usable candles. "
        "Checks count matching native coarse archives. F and M count verified funding events and "
        "5m metrics rows. F− and M− count excluded monthly and daily archives. "
        "Funding for the incomplete final month is unavailable in this monthly feed. "
        "Off counts 5m opens during underlying off-hours on metals only.", "",
        "| Perp | Year | Days | 5m | 15m | 1h | 4h | 1d | Checks | F | F− | M | M− | Off |",
        "| --- |" + " ---: |" * 13,
    ]
    for (symbol, year), row in sorted(coverage.items()):
        values = [str(row[k]) if k != "off_hours" or symbol in SYMBOLS[2:] else "—" for k in keys]
        report.append(f"| {symbol} | {year} | " + " | ".join(values) + " |")
    report += ["", "## Funding cross-check", ""]
    for reason, count in sorted(marks.items()):
        report.append(f"- {reason} · {count} monthly archives")
    report += ["", "## Archive exceptions", ""]
    for reason, count in sorted(errors.items()):
        report.append(f"- {reason.strip()} · {count} partitions")
    report += ["", f"Calendar `{CALENDAR}`. [Source policy, reproducibility and limitations](MODEL-SOURCES.md).",
               "Each accepted coarse candle uses complete 5m parents. A native mismatch excludes that "
               "interval for the whole partition. Raw flags and dates remain in local receipts. "
               "Unpublished observations, missing mark prices and unresolved funding cannot qualify for replay.", ""]
    Path("docs/MODEL-COVERAGE.md").write_text("\n".join(report), encoding="utf-8", newline="\n")
    print(digest, errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--until", required=True, type=date.fromisoformat)
    audit(parser.parse_args().until)
