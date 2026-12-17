"""Historical spot benchmark from the same engine that produces the current plans."""

import json
import subprocess
import time

import numpy as np
from expanded_history import CRYPTO, MINUTE, OUT, ROOT, cached, digest, periods
from quant_archive import INTERVALS, load

BENCH = OUT / "engine"
BUNDLE = BENCH / "spot.mjs"
INDEX = "ac9bf6d723ec22ccf48589c40fb66468608f209fc865815574d7d7a79f8f3c8f"


def build():
    BENCH.mkdir(exist_ok=True, parents=True)
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            (
                "import {rolldown} from 'rolldown';"
                "const b=await rolldown({input:'scripts/research/expanded_replay.ts',platform:'node'});"
                "await b.write({file:process.argv[1],format:'esm'});await b.close()"
            ),
            str(BUNDLE),
        ],
        check=True,
    )


def verified_index():
    registry = json.loads((OUT / "binance.json").read_bytes())
    checks = {k: r["raw"] for k, r in registry.items()}
    if digest(json.dumps(checks, sort_keys=True).encode()) != INDEX:
        raise ValueError("Unexpected spot archive")
    return checks


def aggregate(rows, step, *, complete):
    """Closed UTC buckets. Binance needs a full grid. Quotes are irregular by design."""
    t = rows[:, 0].astype(np.int64)
    if step % MINUTE or step < MINUTE or not len(t) or np.any(np.diff(t) <= 0):
        raise ValueError("Invalid minute input")
    group = t // step * step
    start = np.r_[0, np.flatnonzero(np.diff(group)) + 1]
    end = np.r_[start[1:], len(t)] - 1
    a = np.column_stack(
        [
            group[start],
            rows[start, 1],
            np.maximum.reduceat(rows[:, 2], start),
            np.minimum.reduceat(rows[:, 3], start),
            rows[end, 4],
            np.add.reduceat(rows[:, 5], start) if complete else end - start + 1,
            np.add.reduceat(rows[:, 6], start) if complete else np.zeros(len(start)),
        ]
    )
    if complete:
        a = a[end - start + 1 == step // MINUTE]
    return a


def reconcile_spot(symbol, start, end, minutes, registered):
    label = f"{start:%Y-%m}"
    sha, bars, _ = load(
        symbol, "15m", ("monthly", label, start, end), download=start.year == 2017
    )
    if start.year >= 2018 and registered.get(label) != sha:
        raise ValueError("15m archive drift")
    a = aggregate(minutes, INTERVALS["15m"], complete=True)
    b = np.asarray(bars)
    common, i, j = np.intersect1d(a[:, 0], b[:, 0], return_indices=True)
    same = np.isclose(a[i], b[j], rtol=1e-9, atol=1e-7)
    # Do not replace an incomplete or disputed bar by a candle from a different grid.
    clean = common[same.all(axis=1)]
    keep = np.isin(minutes[:, 0].astype(np.int64) // 900000 * 900000, clean)
    return minutes[keep], {
        "native": sha,
        "accepted": len(clean),
        "no_native": len(a) - len(common),
        "conflicts": int((~same.all(axis=1)).sum()),
        "dropped_minutes": int((~keep).sum()),
        "conflicts_by_field": (~same).sum(axis=0).tolist(),
    }


def prepare(symbol):
    index = verified_index()
    registered = {
        r["period"]: r["sha256"]
        for r in json.loads((ROOT / "coverage-15m.json").read_bytes())[symbol][
            "receipts"
        ]
    }
    checks = {}
    groups = {"1h": [], "4h": []}
    for start, end in periods("binance", symbol):
        key = f"{symbol}-{start:%Y-%m}"
        bars, _ = cached("binance", symbol, start, index[key])
        data, checks[key] = reconcile_spot(symbol, start, end, bars, registered)
        if not len(data):
            continue
        for tf, part in groups.items():
            part.append(aggregate(data, INTERVALS[tf], complete=True))
        path = BENCH / f"{key}.npz"
        np.savez_compressed(path, bars=data)
        checks[key]["sha256"] = digest(path.read_bytes())
    (BENCH / f"{symbol}-verified.json").write_text(
        json.dumps(checks, indent=2, sort_keys=True)
    )
    print(
        symbol,
        {
            k: sum(x[k] for x in checks.values())
            for k in ["accepted", "conflicts", "no_native", "dropped_minutes"]
        },
        flush=True,
    )
    return {tf: np.vstack(part) for tf, part in groups.items()}


def replay(symbol, tf, segment, bundle):
    blob = segment.astype("<f8", copy=False).tobytes()
    key = digest(bundle + symbol.encode() + tf.encode() + blob)
    cache = BENCH / (key + ".json")
    receipt = cache.with_suffix(".sha256")
    if cache.exists() and receipt.exists():
        result = cache.read_bytes()
        if digest(result) != receipt.read_text():
            raise ValueError("Engine receipt changed")
    else:
        result = subprocess.check_output(
            ["node", "--max-old-space-size=384", str(BUNDLE), symbol, tf], input=blob
        )
        cache.write_bytes(result)
        receipt.write_text(digest(result))
    obj = json.loads(result)
    targets = [row[0] for row in obj["proposals"]]
    if (
        obj["count"] != len(segment) - 119
        or targets != sorted(set(targets))
        or not set(targets) <= set(segment[119:, 0] + INTERVALS[tf])
    ):
        raise ValueError("Bad engine decision timestamps")
    return obj | {"key": key, "sha256": digest(result)}


def run(symbol, tf, bars):
    started = time.monotonic()
    bundle = BUNDLE.read_bytes()
    step = INTERVALS[tf]
    blocks = np.split(bars, np.flatnonzero(np.diff(bars[:, 0]) != step) + 1)
    records = []
    for i, segment in enumerate(blocks):
        if len(segment) < 120:
            continue
        info = replay(symbol, tf, segment, bundle)
        records.append(
            {k: info[k] for k in ("engine", "key", "sha256", "count")}
            | {"first": int(segment[0, 0]), "end": int(segment[-1, 0] + step)}
        )
        print(
            symbol,
            tf,
            i + 1,
            "/",
            len(blocks),
            info["count"],
            len(info["proposals"]),
            round(time.monotonic() - started),
            flush=True,
        )
    (BENCH / f"{symbol}-{tf}.json").write_text(
        json.dumps({"engine": digest(bundle), "blocks": records}, indent=2)
    )


if __name__ == "__main__":
    build()
    markets = {s: prepare(s) for s in CRYPTO}
    for tf in ("4h", "1h"):
        for symbol, panels in markets.items():
            run(symbol, tf, panels[tf])
