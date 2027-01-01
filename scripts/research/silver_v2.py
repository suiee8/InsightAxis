"""Verify zero-volume candle differences against whole exchange trade archives."""

import csv
import io
import zipfile
from collections import defaultdict

from phase25_forward import checked
from phase28_data import (
    MINUTES,
    MS,
    OLD,
    ROOT,
    aggregate,
    encode,
    epoch,
    inputs,
    matches,
    read,
    sha,
)
from silver_v1 import SYMBOL, reconcile, require
from silver_v1 import session as previous

PINS = {
    "2026-12-12": "bef7ba8c3b23b26dd2165d80f374de982c267e045b82652f72b8354902bf69a2",
    "2026-12-19": "950760e45cab70d4187042038661003d5975adffc7de5747d78c9595ab54f732",
    "2026-12-20": "85a67e7592f0dde491ac9fbccabbd01fbbc338d8d23d1c576c6f75a53415787e",
}


def trades(day, raw, expected):
    require(sha(raw) == expected)
    start = epoch(day)
    buckets = defaultdict(list)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        name = f"XAGUSDT-aggTrades-{day}.csv"
        require(z.namelist() == [name] and z.getinfo(name).file_size < 128 * 1024**2)
        last = None
        with z.open(name) as file:
            rows = csv.DictReader(io.TextIOWrapper(file, encoding="ascii"))
            for x in rows:
                t, a = int(x["transact_time"]), int(x["agg_trade_id"])
                require(
                    start <= t < start + MS and x["is_buyer_maker"] in ("true", "false")
                )
                require(last is None or (t >= last[0] and a == last[1] + 1))
                last = t, a
                buckets[t // 60000 * 60000].append(
                    {
                        "T": t,
                        "a": a,
                        "p": x["price"],
                        "q": x["quantity"],
                        "m": x["is_buyer_maker"] == "true",
                    }
                )
    return buckets


def verify(day, meta, stored=None):
    require(meta == checked(OLD / f"{SYMBOL}-{day}.json"))
    doc = inputs(SYMBOL, day)
    bars = doc["bars"]
    if stored is not None:
        require(
            all(
                encode(stored[k]) == encode(doc[k])
                for k in ("bars", "sources", "gaps", "events", "oi")
            )
        )
    return check_tape(day, meta, bars)


def historical(day, doc):
    # This checkpoint predates forward collection. Descriptive learning only.
    digest = sha(encode(doc))
    require(
        str(day) == "2026-12-12"
        and digest == "86dab0333e9a1c4a95e504a25b2e213e7d50df855e23a820a19db6dc17ad9c53"
    )
    meta = {"receipts": digest, "gaps": {"1m": [0], "3m": [0], "5m": [0]}}
    return check_tape(day, meta, doc["bars"])


def check_tape(day, meta, bars):
    archive = read(ROOT / "context" / SYMBOL / f"{day}-aggTrades.json")
    require(
        archive
        and archive["source"] == "archive"
        and archive["symbol"] == SYMBOL
        and archive["day"] == str(day)
        and archive["kind"] == "aggTrades"
    )
    digest = archive["sha"]
    require(digest == PINS.get(str(day), digest))
    tape = trades(day, (OLD / "silver-v2" / f"{day}.zip").read_bytes(), digest)
    gaps = dict(meta["gaps"])
    conflicts = []
    for tf in ("3m", "5m"):
        size = MINUTES[tf]
        children = bars["1m"]
        bad = []
        for i, (generated, native) in enumerate(
            zip(aggregate(children, size), bars[tf], strict=True)
        ):
            if matches([generated], [native]):
                continue
            part = children[i * size : (i + 1) * size]
            records = [r for bar in part for r in tape[bar[0]]]
            reconcile(part, native, records, size * 60000)
            bad.append([tf, native[0]])
        require(gaps[tf] == ([0] if bad else []))
        conflicts.extend(bad)
        gaps[tf] = []
    require(conflicts and meta["gaps"]["1m"] == meta["gaps"]["5m"])
    gaps["1m"] = []
    for tf, size in MINUTES.items():
        if size > 5:
            require(matches(aggregate(bars["5m"], size // 5), bars[tf]))
    return {**meta, "gaps": gaps}, {
        "version": "XAG-v2",
        "day": str(day),
        "session": meta["receipts"],
        "tape": digest,
        "n": len(conflicts),
        "conflicts": conflicts,
    }


def session(symbol, day, meta, stored=None):
    if (
        symbol != SYMBOL
        or not meta
        or str(day) <= "2026-12-13"
        or not (meta["gaps"]["3m"] or meta["gaps"]["5m"])
    ):
        return previous(symbol, day, meta)
    try:
        return verify(day, meta, stored)
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        OverflowError,
        EOFError,
        zipfile.BadZipFile,
        csv.Error,
    ) as exc:
        return meta, {"version": "XAG-v2", "day": str(day), "error": type(exc).__name__}
