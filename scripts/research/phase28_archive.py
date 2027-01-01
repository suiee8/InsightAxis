"""Checksum-verified daily enrichment. No substitute for a missing settlement mark."""

import csv
import hashlib
import io
import math
import tempfile
import zipfile
from datetime import UTC, datetime
from urllib.request import urlopen

from phase28_data import ARCHIVE, MS, ROOT, epoch, fetch, guard, now, put, read, request

KINDS = ("markPriceKlines", "indexPriceKlines", "bookDepth", "aggTrades")


def summarize(stream, kind, lo):
    reader = csv.reader(stream)
    first = next(reader)
    last = -1
    prior = -1
    count = 0
    data = {}
    buckets = {}
    for row in reader:
        if kind == "aggTrades":
            sequence, price, qty, stamp = (
                int(row[0]),
                float(row[1]),
                float(row[2]),
                int(row[5]),
            )
            if not (
                0 < price < math.inf
                and 0 < qty < math.inf
                and (not count or sequence == prior + 1)
            ):
                raise ValueError("Bad aggregate trade")
            prior = sequence
            minute = (stamp - lo) // 60000
            b = buckets.setdefault(minute, [0, 0.0, 0.0])
            b[0] += 1
            b[1] += qty
            b[2] += qty if row[6].lower() == "false" else 0
        elif kind == "bookDepth":
            stamp = int(
                datetime.fromisoformat(row[0]).replace(tzinfo=UTC).timestamp() * 1000
            )
            pct, depth = float(row[1]), float(row[3])
            if not math.isfinite(pct) or not 0 <= depth < math.inf:
                raise ValueError("Invalid depth")
            b = buckets.setdefault((stamp - lo) // 300000, {})
            b[str(pct)] = depth
        else:
            stamp = int(row[0])
            if stamp != lo + count * 300000 or not 0 < float(row[4]) < math.inf:
                raise ValueError("Invalid price archive")
            buckets[count] = float(row[4])
        if stamp < last or not lo <= stamp < lo + MS:
            raise ValueError("Invalid archive timeline")
        last = stamp
        count += 1
    if not first or not count or (kind.endswith("Klines") and count != 288):
        raise ValueError("Incomplete archive")
    data.update(n=count, values=buckets)
    return data


def archive(s, day, kind):
    guard(s, day)
    if kind not in KINDS:
        raise ValueError("Unsupported archive")
    label = "5m" if kind.endswith("Klines") else kind
    name = f"{s}-{label}-{day}.zip"
    url = f"{ARCHIVE}{kind}/{s}/" + ("5m/" if kind.endswith("Klines") else "") + name
    checksum, filename = fetch(url + ".CHECKSUM", 512).decode().split()
    if filename.lstrip("*") != name:
        raise ValueError("Archive identity")
    with tempfile.TemporaryFile() as tmp:
        h = hashlib.sha256()
        with urlopen(url, timeout=18) as res:
            if res.geturl() != url:
                raise ValueError("Archive redirect")
            while block := res.read(262144):
                if tmp.tell() + len(block) > 128 * 1024**2:
                    raise ValueError("Archive budget")
                tmp.write(block)
                h.update(block)
        if h.hexdigest() != checksum:
            raise ValueError("Archive digest")
        if kind == "aggTrades" and s == "XAGUSDT":
            from phase28_data import OLD, atomic

            target = OLD / "silver-v2" / f"{day}.zip"
            if not target.exists():
                tmp.seek(0)
                atomic(target, tmp.read())
        with zipfile.ZipFile(tmp) as z:
            [member] = z.infolist()
            if member.filename != name[:-4] + ".csv" or member.file_size > 1024**3:
                raise ValueError("Archive member")
            with z.open(member) as stream:
                return {
                    **summarize(io.TextIOWrapper(stream), kind, epoch(day)),
                    "url": url,
                    "sha": checksum,
                }


def enrich(s, day, kind):
    guard(s, day)
    if kind not in KINDS:
        raise ValueError("Unsupported source")
    path = ROOT / "context" / s / f"{day}-{kind}.json"
    old = read(path)
    if old and old["source"] == "archive":
        return old
    try:
        record = {**archive(s, day, kind), "source": "archive"}
        if (
            old
            and old.get("source") == "REST"
            and old["values"] != list(record["values"].values())
        ):
            raise ValueError("REST disagreement")
    except OSError:
        if old or not kind.endswith("Klines"):
            raise
        lo = epoch(day)
        log = []
        rows = request(s, kind, "5m", lo, lo + MS, log)
        if len(rows) != 288 or any(
            r[0] != lo + i * 300000 or not 0 < float(r[4]) < math.inf
            for i, r in enumerate(rows)
        ):
            raise ValueError("Incomplete REST context")
        record = {
            "n": len(rows),
            "values": [float(r[4]) for r in rows],
            "source": "REST",
            "url": log[0][0],
            "sha": log[0][1],
        }
    record.update(day=str(day), symbol=s, kind=kind, observed=now())
    if isinstance(record["values"], dict):
        record["values"] = {str(k): v for k, v in record["values"].items()}
    put(path, record)
    return record
