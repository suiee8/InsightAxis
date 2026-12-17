"""Reproducible, closed-bar inputs for the offline confidence study."""

import json
import math
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import numpy as np
from calibration_data import MARKETS, digest
from matched_history import reconcile
from metals_features import END, START, UNTIL, packet
from phase28_data import MS, candles, valid_funding
from quant_archive import INTERVALS, ROOT, aggregate, epoch, load, periods

OUT = ROOT / "confidence"
ENGINE = OUT / "engine.mjs"
OLD = date(2024, 1, 1), date(2025, 3, 1)
NEW = START, END
TFS = ("5m", "15m", "1h", "4h")


def build():
    OUT.mkdir(exist_ok=True)
    script = (
        "import {rolldown} from 'rolldown';"
        "const b=await rolldown({input:'scripts/research/confidence_replay.ts',platform:'node'});"
        f"await b.write({{file:'{ENGINE.as_posix()}',format:'esm'}});await b.close()"
    )
    subprocess.run(["node", "--input-type=module", "-e", script], check=True)


def verify(s, bars, log):
    base = (
        "fapi.binance.com/fapi/v1" if s.startswith("XA") else "api.binance.com/api/v3"
    )
    lo, hi = map(epoch, NEW)
    results = {}
    for tf in TFS:
        step = INTERVALS[tf]
        diffs = []
        for a in range(lo, hi, 1000 * step):
            b = min(hi, a + 1000 * step)
            url = f"https://{base}/klines?symbol={s}&interval={tf}&startTime={a}&endTime={b - 1}&limit=1000"
            native = candles(packet(url, log), a, b, tf)
            for row in native:
                archive = bars[tf][(row[0] - lo) // step]
                fields = [
                    j
                    for j, (v, w) in enumerate(zip(row, archive, strict=True))
                    if not math.isclose(v, w, abs_tol=1e-8, rel_tol=1e-10)
                ]
                if fields:
                    if (
                        s != "XAGUSDT"
                        or tf != "5m"
                        or fields != [1]
                        or abs(archive[1] - row[1]) > 0.01000001
                    ):
                        raise ValueError(f"Unexpected {s} {tf} difference at {row[0]}")
                    diffs.append([row[0], float(archive[1]), row[1]])
                    # The matching native interval defines the open for replay.
                    archive[1] = row[1]
        results[tf] = {"checked": len(bars[tf]), "differences": diffs}

    return results


def source(s, era, *, include_minutes=False):
    if s not in MARKETS or era not in (OLD, NEW) or (s.startswith("XA") and era == OLD):
        raise ValueError("Invalid scope")
    log = {}
    raw = {}
    for tf in ("1m", "15m"):
        manifest = json.loads((ROOT / f"coverage-{tf}.json").read_bytes())[s]
        registered = {r["period"]: r["sha256"] for r in manifest["receipts"]}
        raw[tf] = []
        for item in periods(s, era[1]):
            if item[2] < era[0]:
                continue
            if s.startswith("XA") and item[2] == UNTIL:
                lo, hi = epoch(UNTIL), epoch(END)
                size = MS if tf == "15m" else MS // 2
                for a in range(lo, hi, size):
                    url = (
                        f"https://fapi.binance.com/fapi/v1/klines?symbol={s}&interval={tf}"
                        f"&startTime={a}&endTime={a + size - 1}&limit=1000"
                    )
                    raw[tf].extend(
                        map(tuple, candles(packet(url, log), a, a + size, tf))
                    )
            else:
                sha, rows, rejected = load(s, tf, item, download=False)
                if rejected or registered.get(item[1]) != sha:
                    raise ValueError("Source drift")
                log[tf + item[1]] = sha
                raw[tf].extend(rows)
    lo, hi = map(epoch, era)
    openings = reconcile(raw["1m"], raw["15m"], lo, hi)
    funding = []
    if s.startswith("XA"):
        url = (
            f"https://fapi.binance.com/fapi/v1/fundingRate?symbol={s}"
            f"&startTime={lo}&endTime={hi - 1}&limit=1000"
        )
        events = packet(url, log)
        for i, t in enumerate(range(lo, hi, MS)):
            funding.extend(valid_funding(s, t, events[i * 6 : i * 6 + 6]))
        if len(funding) != len(events) or len(funding) != 6 * (hi - lo) // MS:
            raise ValueError("Incomplete funding")
    bars = {}
    for tf in TFS:
        parent = "1m" if tf == "5m" else "15m"
        data = np.asarray(
            list(aggregate(raw[parent], INTERVALS[parent], INTERVALS[tf])), dtype="<f8"
        )
        if not np.array_equal(data[:, 0], np.arange(lo, hi, INTERVALS[tf])):
            raise ValueError("Gap")
        bars[tf] = data
    native = verify(s, bars, log) if era == NEW else {}
    if include_minutes:
        bars["1m"] = np.asarray(raw["1m"], dtype="<f8")
    return bars, {
        "native": native,
        "sources": log,
        "funding": funding,
        "open_differences": openings,
    }


def replay(s, tf, bars, stride):
    blob = bars.tobytes()
    key = digest(
        ENGINE.read_bytes() + s.encode() + tf.encode() + str(stride).encode() + blob
    )
    path = OUT / (key + ".json")
    if not path.exists():
        start = time.monotonic()
        raw = subprocess.check_output(
            ["node", "--max-old-space-size=384", str(ENGINE), s, tf, str(stride)],
            input=blob,
        )
        data = json.loads(raw)
        print(
            s,
            tf,
            stride,
            len(data["decisions"]),
            sum(bool(d["plan"]) for d in data["decisions"]),
            round(time.monotonic() - start, 1),
            flush=True,
        )
        path.write_bytes(raw)
        path.with_suffix(".sha256").write_text(digest(raw))
    raw = path.read_bytes()
    if digest(raw) != path.with_suffix(".sha256").read_text():
        raise ValueError("Damaged replay")
    data = json.loads(raw)
    if [d["barT"] for d in data["decisions"]] != bars[119::stride, 0].tolist():
        raise ValueError("Unexpected engine cadence")
    return data | {"receipt": key}


if __name__ == "__main__":
    build()
    with ThreadPoolExecutor(4) as pool:
        work = []
        for s in reversed(MARKETS):
            bars, meta = source(s, NEW)
            for tf in reversed(TFS):
                work.append(
                    pool.submit(replay, s, tf, bars[tf], 3 if tf == "5m" else 1)
                )
        for job in work:
            job.result()
