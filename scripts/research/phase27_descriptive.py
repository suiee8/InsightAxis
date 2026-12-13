"""Development-only barrier counts. No fits, trial registration, replay decisions or promotion."""

import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np
from ma1_barriers import funding
from ma1_models import (
    CUTOFF,
    INTERVALS,
    INVENTORY,
    SYMBOLS,
    context,
    load_manifest,
    series,
)
from model_trials import file_digest
from perp_coverage import fingerprint
from phase25_data import END, MS, START, candles, epoch_ms

DEST = Path("apps/api/src/insightaxis_api/ledger/plan_cells.json")
RECENT = epoch_ms(START)
WEIGHT = 4
MULTIPLE = 2


def posterior(hits, n, multiple=2):
    if not 0 <= hits <= n or multiple <= 0:
        raise ValueError("Invalid counts")
    prior = 1 / (1 + multiple)
    a, b = hits + WEIGHT * prior, n - hits + WEIGHT * (1 - prior)
    draws = np.random.default_rng(104729).beta(a, b, 100000)
    return {
        "p": a / (a + b),
        "interval": np.quantile(draws, [0.025, 0.975]).tolist(),
        "priorShare": WEIGHT / (n + WEIGHT),
    }


def coarse(fine, step):
    size = step // 300000
    if (
        size < 1
        or step % 300000
        or fine[0, 0] % step
        or len(fine) % size
        or np.any(np.diff(fine[:, 0]) != 300000)
    ):
        raise ValueError("Incomplete parent grid")
    grid = fine.reshape(-1, size, 7)
    return np.column_stack(
        (
            grid[:, 0, 0],
            grid[:, 0, 1],
            grid[:, :, 2].max(1),
            grid[:, :, 3].min(1),
            grid[:, -1, 4],
            grid[:, :, 5].sum(1),
            grid[:, :, 6].sum(1),
        )
    )


def reference(bars):
    # Wilder seed and EWMA of true range, alpha 2/(14+1).
    high, low, close = bars[:, 2], bars[:, 3], bars[:, 4]
    tr = np.maximum(high[1:], close[:-1]) - np.minimum(low[1:], close[:-1])
    out = np.full(len(bars), np.nan)
    if len(tr) >= 14:
        out[14] = tr[:14].mean()
        for i in range(15, len(bars)):
            out[i] = (13 * out[i - 1] + 2 * tr[i - 1]) / 15
    return out


def counts(bars, tf, ctx, excluded, tick):
    step = INTERVALS[tf]
    width = max(120, math.ceil(36 * 49 * step / MS)) * MS
    start = CUTOFF - 3 * width
    samples = defaultdict(list)
    valid = np.array([int((t - RECENT) // MS) not in excluded for t in bars[:, 0]])
    indices = np.flatnonzero(valid)
    for run in np.split(indices, np.flatnonzero(np.diff(indices) != 1) + 1):
        if len(run) < 71:
            continue
        data = bars[run]
        if np.any(np.diff(data[:, 0]) != step):
            raise ValueError("Gap")
        risk = reference(data)
        for i in range(21, len(data) - 49, 49):
            t = int(data[i, 0]) + step
            end = t + 49 * step
            fold = (t - start) // width
            if not 0 <= fold < 3 or end > start + (fold + 1) * width or not risk[i] > 0:
                continue
            w = data[i + 2 : i + 50]
            entry = w[0, 1]
            marks = funding(ctx, t + step, end)
            for side, sign in (("long", 1), ("short", -1)):
                # Size the default preview for round-trip friction at the adverse stop.
                distance = (
                    math.ceil(
                        max(risk[i], entry * 0.0024 / (0.15 + 0.0012 * sign)) / tick
                    )
                    * tick
                )
                if distance > 3 * risk[i]:
                    anchor = (
                        min(data[i - 19 : i + 1, 3])
                        if sign > 0
                        else max(data[i - 19 : i + 1, 2])
                    )
                    distance = sign * (entry - anchor)
                    if distance < 0.75 * risk[i] or distance < entry * 0.0024 / (
                        0.15 + 0.0012 * sign
                    ):
                        continue
                stop, goal = entry - sign * distance, entry + sign * MULTIPLE * distance
                if min(goal, stop) <= 0:
                    continue
                high, low = (w[:, 2], w[:, 3]) if sign > 0 else (w[:, 3], w[:, 2])
                wins = sign * (high - goal) >= 0
                losses = sign * (low - stop) <= 0
                touch = np.flatnonzero(wins | losses)
                if not len(touch):
                    continue
                j = touch[0]
                if wins[j] and losses[j]:
                    continue
                # Uncertain funding order inside the exit bar is not imputed.
                carry = None
                if marks is not None and not any(
                    w[j, 0] < u < w[j, 0] + step for u, _, _ in marks
                ):
                    carry = sum(
                        -sign * rate * mark / distance
                        for u, rate, mark in marks
                        if t + step < u <= w[j, 0]
                    )
                samples[side].append((t, fold, int(wins[j]), carry))
    result = {}
    for side in ("long", "short"):
        values = samples[side]
        n = len(values)
        hits = sum(x[2] for x in values)
        known = [x[3] for x in values if x[3] is not None]
        result[side] = dict(
            n=n,
            spent=sum(1740787200000 <= x[0] < RECENT for x in values),
            recent=sum(x[0] >= RECENT for x in values),
            hits=hits,
            first=values[0][0] if n else None,
            last=values[-1][0] if n else None,
            folds=[sum(x[1] == i for x in values) for i in range(3)],
            fundingN=len(known),
            carry=float(np.mean(known)) if known else None,
            **posterior(hits, n),
        )
    return result


def main():
    inventory = load_manifest()
    inputs = json.loads(Path("docs/phase25.json").read_bytes())["family"]["inputs"]
    doc = {
        "inventory": INVENTORY,
        "cutoff": CUTOFF,
        "weight": WEIGHT,
        "multiple": MULTIPLE,
        "generator": file_digest(Path(__file__)),
        "cells": {},
    }
    for s in SYMBOLS:
        fine = series(inventory, s, "5m")
        ctx = context(inventory, s)
        for tf, step in INTERVALS.items():
            log = []
            excluded = set()
            if step < 300000:
                if not (
                    Path("data/quant-research/phase25/rest") / s / "klines" / tf
                ).is_dir():
                    raise ValueError("Phase 25 receipt cache required")
                bars = np.asarray(candles(s, tf, START, END, log))
                bars = bars[bars[:, 0] < CUTOFF]
                excluded = set(inputs[s]["gaps"][tf] + inputs[s]["gaps"]["5m"])
            else:
                bars = coarse(fine, step)
            cell = counts(bars, tf, ctx, excluded, 0.1 if s == "BTCUSDT" else 0.01)
            doc["cells"][s + "/" + tf] = {
                "source": "M-A1 verified 5m" if not log else "Phase 25 native",
                "hash": fingerprint(
                    [
                        inventory[s]["files"]["5m"],
                        inventory[s]["context"],
                        tf,
                        log,
                        sorted(excluded),
                    ]
                ),
                "bars": len(bars)
                - len([x for x in excluded if RECENT + x * MS < CUTOFF]) * MS // step,
                "start": int(bars[0, 0]),
                "sides": cell,
            }
            print(s, tf, cell["long"]["n"], cell["short"]["n"], flush=True)
    payload = json.dumps(doc, sort_keys=True, allow_nan=False).encode()
    DEST.write_bytes(payload + b"\n")
    print(hashlib.sha256(payload).hexdigest())


if __name__ == "__main__":
    main()
