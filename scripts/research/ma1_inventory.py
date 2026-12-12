"""Build verified M-A1 development arrays and count full UTC days."""

import json
import math
from collections import Counter, defaultdict
from contextlib import ExitStack
from dataclasses import replace
from datetime import date, datetime, UTC
from pathlib import Path

from ma1_data import ROOT, TF, SYMBOLS, EXTRA, parts, owner, first, DAY, END, epoch_ms
from ma1_rest import raw, candles
from perp_coverage import reconcile, fingerprint
from quant_archive import aggregate, INTERVALS
from model_trials import file_digest
import numpy as np
import polars as pl

MS = 86400000
CUTOFF = epoch_ms(END)


def archive(p, log):
    src = owner(p)
    receipt = src.validated(p)
    log.append([p.key, receipt["status"], fingerprint(receipt)])
    if receipt["status"] != "verified":
        return None
    if receipt.get("issues") or receipt["shards"] != 1:
        raise ValueError("gate")
    table = pl.read_parquet(src.location(p) / "part-00000.parquet", parallel="none")
    if (
        len(table) != receipt["rows"]
        or not (table["symbol"] == p.symbol).all()
        or not (table["market"] == "um").all()
    ):
        raise ValueError("instrument")
    if p.interval in TF or p.dataset == "metrics":
        step = INTERVALS.get(p.interval, 300000)
        if not np.array_equal(
            table["ts"].to_numpy(), np.arange(epoch_ms(p.start), epoch_ms(p.end), step)
        ):
            raise ValueError("timeline")
    return table


def prices(p, log):
    frame = archive(p, log)
    if frame is not None:
        if not (frame["timeframe"] == p.interval).all():
            raise ValueError("interval")
        return frame.select("ts", "o", "h", "l", "c", "v", "bv").rows()
    if log[-1][1] == "http_404" or (
        p.symbol == "XAGUSDT" and p.start == first(p.symbol)
    ):
        rows, checks = candles(p)
        log.append([p.key, "rest" if rows else "empty", fingerprint(checks)])
        if rows:
            start = ((rows[0][0] + MS - 1) // MS) * MS
            return [r for r in rows if r[0] >= start]
    return []


def recheck(p, fine, native, log):
    tf = p.interval
    agg = np.asarray(list(aggregate(fine, 300000, INTERVALS[tf])))
    other = np.asarray(native)
    if not len(agg) or agg.shape != other.shape:
        return
    bad = (agg[:, :5] != other[:, :5]).any(1) | (
        ~np.isclose(agg[:, 5:], other[:, 5:], atol=1e-8, rtol=1e-10)
    ).any(1)
    for t in sorted(set(agg[bad, 0] // MS)):
        d = datetime.fromtimestamp(t * 86400, UTC).date()
        for interval in ("5m", tf):
            q = replace(p, start=d, end=d + DAY, interval=interval)
            rows, checks = candles(q)
            source = fine if interval == "5m" else native
            match = rows == [r for r in source if r[0] // MS == t]
            log.append(
                [
                    q.key,
                    "REST matches archive" if match else "REST differs",
                    fingerprint(checks),
                ]
            )


def price_files(symbol):
    log = []
    coverage = defaultdict(Counter)
    gaps = []
    with ExitStack() as stack:
        outputs = {
            tf: stack.enter_context((ROOT / f"{symbol}-{tf}.bin").open("wb"))
            for tf in TF
        }
        for p in parts(symbol, "5m"):
            year = coverage[str(p.start.year)]
            year["requested"] += (p.end - p.start).days
            fine = prices(p, log)
            for tf in TF:
                q = replace(p, interval=tf)
                native = fine if tf == "5m" else prices(q, log)
                if not fine or not native:
                    continue
                if tf != "5m":
                    native = [r for r in native if r[0] >= fine[0][0]]
                    if not reconcile(fine, native, tf):
                        gaps.append(q.key)
                        recheck(q, fine, native, log)
                        continue
                rows = list(aggregate(fine, 300000, INTERVALS[tf]))
                np.asarray(rows, dtype="<f8").tofile(outputs[tf])
                year[tf] += len(rows) * INTERVALS[tf] // MS
            for k in EXTRA:
                bars = prices(replace(p, dataset=k), log)
                year[k] += len(bars) // 288
    obj = dict(
        log=log,
        coverage=coverage,
        gaps=gaps,
        files={tf: file_digest(ROOT / f"{symbol}-{tf}.bin") for tf in TF},
    )
    (ROOT / f"{symbol}-prices.json").write_text(json.dumps(obj, sort_keys=True))
    print(symbol, coverage["2026"], len(gaps), flush=True)


def context(symbol, log, coverage):
    events = []
    ranges = []
    oi = []
    for p in list(parts(symbol, "fundingRate")) + [None]:
        start, end = (p.start, p.end) if p else (date(2026, 12, 1), END)
        table = archive(p, log) if p else None
        rows, r = raw(symbol, "fundingRate", "none", epoch_ms(start), epoch_ms(end))
        log.append([r["url"], r["status"], r["sha256"]])
        records = [
            (
                int(x["fundingTime"]),
                float(x["fundingRate"]),
                float(x.get("markPrice") or 0),
            )
            for x in rows
            if x["symbol"] == symbol
        ]
        if table is not None:
            if len(records) != len(table) or any(
                abs(t - ts) > 60000 or rate != v
                for (t, rate, _), (ts, v) in zip(
                    records, table.select("ts", "rate").rows()
                )
            ):
                continue
        elif p and log[-2][1] != "http_404":
            continue
        if not records:
            continue
        if not (
            epoch_ms(start) <= records[0][0] < epoch_ms(start) + 60001
            and records[-1][0] < epoch_ms(end) <= records[-1][0] + 28860000
            and all(0 < b[0] - a[0] <= 28860000 for a, b in zip(records, records[1:]))
            and np.isfinite(records).all()
        ):
            continue
        events.extend(records)
        ranges.append([epoch_ms(start), epoch_ms(end)])
        coverage[str(start.year)]["funding"] += len(records)
    for p in parts(symbol, "metrics"):
        table = archive(p, log)
        if table is not None:
            values = table.select("ts", "open_interest").rows()
        elif p.start >= END - 30 * DAY or p.start == first(symbol):
            rows, r = raw(
                symbol, "openInterestHist", "5m", epoch_ms(p.start), epoch_ms(p.end)
            )
            log.append([r["url"], r["status"], r["sha256"]])
            values = [
                (int(x["timestamp"]), float(x["sumOpenInterest"]))
                for x in rows
                if x["symbol"] == symbol
            ]
        else:
            continue
        if (
            len(values) == 288
            and np.isfinite(values).all()
            and min(v for _, v in values) >= 0
            and all(
                t == epoch_ms(p.start) + i * 300000 for i, (t, _) in enumerate(values)
            )
        ):
            oi.extend(values)
            coverage[str(p.start.year)]["oi"] += 1
    dest = ROOT / f"{symbol}-context.npz"
    np.savez(
        dest,
        events=np.array(events).reshape(-1, 3),
        ranges=np.array(ranges).reshape(-1, 2),
        oi=np.array(oi).reshape(-1, 2),
    )
    print(symbol, len(events), len(oi), flush=True)
    return file_digest(dest)


def inventory():
    registry = {}
    lines = [
        "# Phase 24 M-A1 coverage",
        "",
        "Development only. All dates UTC through 11 December 2026. Full days by interval and 5m reference series. OI counts complete 5m days. Funding counts accepted settlement events. No spot or futures substitution.",
        "",
        "| USD-M | Year | Requested days | 5m | 15m | 1h | 4h | 1d | Mark | Index | OI | Funding |",
        "| --- |" + " ---: |" * 11,
    ]
    for s in SYMBOLS:
        rec = json.loads((ROOT / f"{s}-prices.json").read_text())
        years = {k: Counter(v) for k, v in rec["coverage"].items()}
        rec["context"] = context(s, rec["log"], years)
        rec["coverage"] = years
        registry[s] = rec
        for y, v in sorted(years.items()):
            lines.append(
                f"| {s} | {y} | "
                + " | ".join(
                    str(v[k]) for k in ("requested", *TF, *EXTRA, "oi", "funding")
                )
                + " |"
            )
    h = fingerprint(registry)
    (ROOT / f"inventory-{h}.json").write_text(json.dumps(registry, sort_keys=True))
    lines += [
        "",
        f"Manifest SHA-256 `{h}`. [Earlier coverage](MODEL-COVERAGE-PHASE23.md).",
        "",
        "## Excluded native conflicts",
        "",
    ]
    for s, r in registry.items():
        lines.append(
            f"- {s} · "
            + (
                ", ".join(k.split("/")[-2] + " " + k.split("/")[-1] for k in r["gaps"])
                or "none"
            )
        )
    Path("docs/MODEL-COVERAGE.md").write_text(
        "\n".join(lines) + "\n", encoding="utf8", newline="\n"
    )
    print(h)


if __name__ == "__main__":
    import sys

    if "--prices" in sys.argv:
        for s in SYMBOLS:
            price_files(s)
    else:
        inventory()
