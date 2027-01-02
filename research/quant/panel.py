"""Build causal 4h panels and refit both the historical and revised forecast schedules."""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import numpy as np
import pandas as pd
import torch

from .data import MS, aggregate, archive, validate
from .experiment import Experiment
from .model import predict, train

STEP = MS["4h"]
SPOT_START = 1633046400000
STOP = 1740787200000
TEST = ("BTCUSDT", "ETHUSDT")
AUX = tuple(s + "USDT" for s in ("ADA", "AVAX", "BCH", "BNB", "DOGE", "LINK", "LTC", "SOL", "TRX", "XRP"))
FOLDS = ((1672632000000, 1704153600000), (1704168000000, 1735689600000), (1735704000000, STOP))
CACHE = Path("artifacts/quant-followup")
SCHEDULES = ("legacy", "pair", "pool")
TAIL = 90 * MS["1d"]


def spot(root, symbol):
    path = root / "evidence-v2/parquet/klines/spot" / symbol / "4h/*/*.parquet"
    with duckdb.connect() as db:
        df = db.execute(
            """select ts+? close_time,o,h,l,c,v from read_parquet(?)
            where market='spot' and symbol=? and timeframe='4h' and ts>=? and ts<?""",
            [STEP, str(path), symbol, SPOT_START, STOP],
        ).df()
    x = validate(df, STEP)
    if x.close_time.iat[0] != SPOT_START + STEP or x.close_time.iat[-1] != STOP:
        raise ValueError("incomplete spot archive")
    return x


def build(root, cache):
    run = Experiment(cache)
    inventory = {}
    for asset in TEST + AUX:
        main = asset in TEST
        x = (
            archive(root / "quant-research/phase23/klines/um", asset, "4h", 1577836800000, STOP)
            if main
            else spot(root, asset)
        )
        ctx = {tf: aggregate(x, "4h", tf) for tf in run.higher}
        run.add_frames(asset, "crypto", x, ctx, weekly_min=48 if main else 12)
        inventory[asset] = dict(
            venue="um" if main else "spot",
            start=int(x.close_time.iat[0]),
            stop=int(x.close_time.iat[-1]),
            bars=len(x),
            eligible=int(run.frames[-1].eligible.sum()),
            sha256=hashlib.sha256(x.to_numpy(dtype="<f8").tobytes()).hexdigest(),
        )
    return run, inventory


def panel(run):
    return (
        pd.concat(run.frames, ignore_index=True).sort_values(["close_time", "asset"]).reset_index(drop=True)
    )


def blocks(run, data, method, first, last):
    """Every train/calibration/selection label must finish before the next block's embargo."""
    data = data[data.eligible]
    pair = data[data.asset < 2]
    test = pair[(pair.close_time >= first) & (pair.end <= last)]
    if method == "legacy":
        fit, meta, cal, tune = run.split(pair[pair.end + STEP < first], STEP)
        return fit, dict(meta=meta, cal=cal, tune=tune, test=test)
    if method not in SCHEDULES:
        raise ValueError(method)
    start = first - 2 * TAIL
    # Sample every twelve hours at a fixed phase to reduce overlap and CPU cost.
    universe = pair if method == "pair" else data
    fit = universe[(universe.end + STEP < start) & ((universe.close_time // STEP) % 3 == 0)]
    cal = pair[(pair.close_time >= start) & (pair.end + STEP < first - TAIL)]
    tune = pair[(pair.close_time >= first - TAIL) & (pair.end + STEP < first)]
    return fit, dict(cal=cal, tune=tune, test=test)


def refit(run, data, method, number, out):
    first, last = FOLDS[number]
    fit, parts = blocks(run, data, method, first, last)
    tapes = run.tapes if method == "pool" else run.tapes[:2]
    if set(fit.asset) != set(range(len(tapes))):
        raise ValueError("missing asset in fit")
    print(method, number + 1, len(fit), "training windows", flush=True)
    net = train(tapes, run.keys(fit), epochs=3)
    record = dict(
        rows=len(fit),
        by_asset={tapes[a].asset: int(n) for a, n in fit.asset.value_counts().items()},
        fit_end=int(fit.end.max()),
        parts={},
    )
    arrays = {}
    prev = record["fit_end"]
    for name, part in parts.items():
        if prev + STEP >= part.close_time.min():
            raise ValueError("overlapping fit or label horizon")
        prev = int(part.end.max())
        keys = run.keys(part)
        q, p = predict(net, tapes, keys)
        arrays[name + "_q"], arrays[name + "_p"], arrays[name + "_keys"] = q, p, keys
        record["parts"][name] = [int(part.close_time.min()), prev, len(part)]
    np.savez_compressed(out.with_suffix(".npz"), **arrays)
    torch.save(net.state_dict(), out.with_suffix(".pt"))
    out.with_suffix(".json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data"))
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--methods", nargs="+", choices=SCHEDULES, default=SCHEDULES)
    args = parser.parse_args()
    torch.set_num_threads(2)
    args.cache.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=args.cache) as tmp:
        run, inventory = build(args.root, tmp)
        try:
            data = panel(run)
            (args.cache / "inventory.json").write_text(
                json.dumps(inventory, indent=2) + "\n", encoding="utf8"
            )
            for method in args.methods:
                for number in range(len(FOLDS)):
                    refit(run, data, method, number, args.cache / f"{method}-{number}")
        finally:
            run.close()


if __name__ == "__main__":
    main()
