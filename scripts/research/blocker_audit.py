"""Read-only study audit. Recovered observations remain in a separate quarantine."""

import csv
import hashlib
import io
import itertools
import json
import math
import zipfile
from datetime import UTC, date, datetime
from pathlib import Path

import polars as pl
from calibration_data import get
from perp_archive import (
    DAY,
    DENY,
    SYMBOLS,
    Partition,
    allow,
    epoch_ms,
    location,
    source,
    validated,
)
from phase25_data import END, INTERVALS, START, aggregate, candles, matches
from phase25_forward import ROOT, checked, due, spans
from safe_context import valid_day

OUT = ROOT.parent / "blocker-audit"


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def ordered(rows, symbol, day):
    if any(s != symbol or v is None for t, s, v in rows):
        raise ValueError("Wrong contract or missing value")
    ordered_rows = sorted((t, v) for t, s, v in rows)
    if not valid_day(ordered_rows, epoch_ms(day)):
        raise ValueError("Incomplete, duplicate, nonfinite or misaligned observations")
    return ordered_rows


def metrics(symbol, day):
    p = Partition(symbol, "um", "metrics", "none", day, day + DAY)
    allow(p)
    if day < START or day >= END:
        raise ValueError("Outside recovery dates")
    if day < date(2026, 12, 12):
        r = validated(p)
        if r["status"] != "flagged" or r["issues"] != ["timestamp_reversals"]:
            raise ValueError("Unexpected archive status")
        raw = (
            pl.read_parquet(location(p) / "*.parquet")
            .select("ts", "symbol", "open_interest")
            .rows()
        )
        checksum = r["checksum"]
    else:
        url = source(p)
        filename = url.split("/")[-1]
        checksum, name = get(url + ".CHECKSUM").decode("ascii").split()
        blob = get(url)
        if name.lstrip("*") != filename or digest(blob) != checksum:
            raise ValueError("Invalid checksum")
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            [member] = archive.infolist()
            if member.filename != filename[:-4] + ".csv" or member.file_size > 2**20:
                raise ValueError("Unexpected content")
            records = csv.DictReader(io.StringIO(archive.read(member).decode()))
            raw = [
                (
                    int(
                        datetime.fromisoformat(x["create_time"])
                        .replace(tzinfo=UTC)
                        .timestamp()
                        * 1000
                    ),
                    x["symbol"],
                    float(x["sum_open_interest"]),
                )
                for x in records
            ]
        (OUT / filename).write_bytes(blob)
    rows = ordered(raw, symbol, day)
    payload = json.dumps(rows, allow_nan=False).encode()
    (OUT / f"{symbol}-{day}.json").write_bytes(payload)
    return {
        "source": source(p),
        "sha256": checksum,
        "derived": digest(payload),
        "n": len(rows),
        "reversed": any(a[0] > b[0] for a, b in itertools.pairwise(raw)),
    }


def marks(probe):
    s, lo, hi = probe["symbol"], probe["start"], probe["end"]
    if s not in SYMBOLS[:2] or not epoch_ms(date(2023, 1, 1)) <= lo < hi <= epoch_ms(
        DENY[0]
    ):
        raise ValueError("Invalid funding window")
    url = f"https://fapi.binance.com/fapi/v1/fundingRate?symbol={s}&limit=1000&startTime={lo}&endTime={hi - 1}"
    raw = get(url)
    rows = json.loads(raw)
    if len(rows) != probe["count"] or any(
        r["symbol"] != s or not lo <= r["fundingTime"] < hi for r in rows
    ):
        raise ValueError("Funding response drift")
    (OUT / f"{s}-{lo}-funding.json").write_bytes(raw)
    prices = [float(r.get("markPrice") or 0) for r in rows]
    return {
        "source": url,
        "sha256": digest(raw),
        "same_bytes": digest(raw) == probe["receipt"],
        "n": len(rows),
        "marks": sum(math.isfinite(x) and x > 0 for x in prices),
    }


def silver(day):
    log = []
    minutes = candles("XAGUSDT", "1m", day, day + DAY, log)
    differences = {}
    for tf in ("3m", "5m"):
        native = candles("XAGUSDT", tf, day, day + DAY, log)
        step = INTERVALS[tf]
        conflicts = []
        for a, b in zip(aggregate(minutes, 60000, step), native, strict=True):
            if matches([a], [b]):
                continue
            children = [r for r in minutes if a[0] <= r[0] < a[0] + step]
            traded = [r for r in children if r[5] > 0]
            explained = False
            if traded:
                rebuilt = (
                    a[0],
                    traded[0][1],
                    max(r[2] for r in traded),
                    min(r[3] for r in traded),
                    traded[-1][4],
                    a[5],
                    a[6],
                )
                explained = matches([rebuilt], [b])
            conflicts.append(
                {
                    "t": a[0],
                    "empty_minutes": sum(r[5] == 0 for r in children),
                    "traded_only_matches": explained,
                }
            )
        differences[tf] = {"n": len(native), "conflicts": conflicts}
    return {"receipts": log, "differences": differences}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    audit = {
        "observed": datetime.now(UTC).isoformat(),
        "quarantine": {},
        "forward": [],
        "funding": [],
    }
    for s in SYMBOLS:
        for day in [START + i * DAY for i in range(12)] + (
            [END - DAY] if s == "XAGUSDT" else []
        ):
            key = f"{s}/{day}"
            try:
                audit["quarantine"][key] = metrics(s, day)
            except ValueError as exc:
                audit["quarantine"][key] = {"error": str(exc)}
    for p in json.loads(Path("docs/interval-funding-checks.json").read_bytes())[
        "probes"
    ]:
        audit["funding"].append(marks(p))
    audit["silver"] = silver(END)
    doc = Path("docs/phase25.json").read_bytes()
    audit["registration"] = digest(doc)
    for trial in json.loads(doc)["trials"]:
        spec = trial["spec"]
        s, tf = spec["symbol"], spec["timeframe"]
        meta = checked(ROOT / f"{s}-{END}.json")
        first = next(due(spec, spec["forward"][-1]))
        audit["forward"].append(
            {
                "id": trial["id"],
                "symbol": s,
                "tf": tf,
                "first": first,
                "first_settlement_end": first + 49 * INTERVALS[tf],
                "review": spec["forward"][-1],
                "blocked_on_dec13": not list(spans(tf, meta, 1)),
                "receipt": meta["receipts"],
            }
        )
    Path("docs/blocker-audit.json").write_bytes(
        (json.dumps(audit, indent=2, sort_keys=True) + "\n").encode()
    )


if __name__ == "__main__":
    main()
