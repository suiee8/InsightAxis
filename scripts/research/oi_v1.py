"""Owner-approved open interest reader. Separate from all frozen model inputs."""

import csv
import io
import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import polars as pl
from blocker_audit import OUT, digest, ordered
from perp_archive import Partition, location, source, validated
from phase25_data import DAY, END, MS, START, SYMBOLS, epoch_ms, fingerprint
from safe_context import valid_day
from stop_replay import load

AUDIT = "17b3f359d66ecba305c10103d83e04b6ca2818368b7338f47af2dae758653dc2"
BASE = dict(
    zip(
        SYMBOLS,
        (
            "e9ab9b2671317ceb309ca537996ea693597b1a98b03d5610d6fc1e2ef4d99b71",
            "ab22d05f9f658944f1339117115c2285d23c5724dd26b079b3d3c531daca6d85",
            "3163c53818fbaf506028d68488c0b92341ceae073ecf25befdd2a509a7bd55cb",
            "4c433b0113df42cac484a8ff0166c2df1e0abc58dd702bf4d56594372da1ba18",
        ),
        strict=True,
    )
)


def pinned(path, expected):
    raw = path.read_bytes()
    if digest(raw) != expected:
        raise ValueError("Source fingerprint mismatch")
    return raw


def recovered(s, day, receipt):
    if s not in SYMBOLS or not START <= day < END:
        raise ValueError("Observation outside authorized window")
    p = Partition(s, "um", "metrics", "none", day, day + DAY)
    if receipt["source"] != source(p) or not receipt["reversed"] or receipt["n"] != 288:
        raise ValueError("Unexpected recovery receipt")
    if day == END - DAY and s == "XAGUSDT":
        name = source(p).split("/")[-1]
        blob = pinned(OUT / name, receipt["sha256"])
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            [member] = z.infolist()
            if member.filename != name[:-4] + ".csv" or member.file_size > 2**20:
                raise ValueError("Unexpected member")
            records = csv.DictReader(io.StringIO(z.read(member).decode()))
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
    else:
        r = validated(p)
        if (
            r["status"] != "flagged"
            or r["issues"] != ["timestamp_reversals"]
            or r["checksum"] != receipt["sha256"]
        ):
            raise ValueError("Only timestamp ordering is repairable")
        raw = (
            pl.read_parquet([location(p) / name for name in r["parquet_sha256"]])
            .select("ts", "symbol", "open_interest")
            .rows()
        )
    values = ordered(raw, s, day)
    derived = pinned(OUT / f"{s}-{day}.json", receipt["derived"])
    if json.dumps(values, allow_nan=False).encode() != derived:
        raise ValueError("Values changed during permutation")
    return values


def series(symbol, as_of):
    """Return only observable points, including the timestamp at as_of."""
    if symbol not in SYMBOLS or as_of < epoch_ms(START):
        raise ValueError("Outside authorized scope")
    evidence = json.loads(pinned(Path("docs/blocker-audit.json"), AUDIT))["quarantine"]
    meta, data = load(symbol + "-" + str(START))
    if meta["hashes"]["oi"] != BASE[symbol]:
        raise ValueError("Prior observations changed")
    base = dict(data["oi"])
    values = []
    for i in range((END - START).days):
        day = START + DAY * i
        start = epoch_ms(day)
        if start > as_of:
            break
        original = [
            (t, float(base[t])) for t in range(start, start + MS, 300000) if t in base
        ]
        receipt = evidence.get(f"{symbol}/{day}")
        if receipt:
            if original:
                raise ValueError("Existing observation collision")
            original = recovered(symbol, day, receipt)
        if not valid_day(original, start):
            raise ValueError("Incomplete day")
        values.extend((t, v) for t, v in original if t <= as_of)
    return values


if __name__ == "__main__":
    report = {
        "version": "OI-v1",
        "start": str(START),
        "exclusive": str(END),
        "audit": AUDIT,
        "series": {},
    }
    for s in SYMBOLS:
        rows = series(s, epoch_ms(END) - 1)
        report["series"][s] = {
            "n": len(rows),
            "base": BASE[s],
            "sha256": fingerprint(rows),
        }
    print(json.dumps(report, indent=2))
