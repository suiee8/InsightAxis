"""Replay component ablations and validation-selected overlays on synchronized clocks."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import torch

from .execution import label, select
from .experiment import native_baseline
from .meta import Meta
from .metrics import calibration
from .model import LEVELS, PatchTST, predict
from .overlay import (
    BASE,
    FREE,
    STRESS,
    account,
    allocations,
    choose,
    corrections,
    evaluate,
    paired_growth,
    reversal_book,
    reversal_trades,
    train_payoff,
)
from .panel import CACHE, FOLDS, SCHEDULES, STEP, TAIL, TEST, blocks, build, panel


def actual(run, rows):
    return np.stack([run.tapes[a].targets(i)[0] for a, i in run.keys(rows)])


def load(run, data, cache, method, number):
    first, last = FOLDS[number]
    fit, parts = blocks(run, data, method, first, last)
    file = cache / f"{method}-{number}"
    audit = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    if len(fit) != audit["rows"] or int(fit.end.max()) != audit["fit_end"]:
        raise ValueError("refit required")
    results = {}
    with np.load(file.with_suffix(".npz"), allow_pickle=False) as saved:
        for name, part in parts.items():
            if not np.array_equal(run.keys(part), saved[name + "_keys"]):
                raise ValueError("misaligned forecast keys")
            results[name] = (part.reset_index(drop=True), saved[name + "_q"], saved[name + "_p"])
    return results, audit


def benchmark(run, a, lo, hi):
    prices = run.prices[a]
    full = run.frames[a].iloc[lo : hi + 1]
    return dict(
        native=native_baseline(prices[lo : hi + 1], full, "all", BASE, 2190),
        ema_free=reversal_book(prices, full, dict(ema=np.ones(len(full))), FREE)["ema"],
        ema=reversal_book(prices, full, dict(ema=np.ones(len(full))))["ema"],
        ema_double=reversal_book(prices, full, dict(ema=np.ones(len(full))), STRESS)["ema"],
    )


def barrier_score(run, rows, a, lo, hi, policy=BASE, threshold=None, unit=False):
    if rows.empty:
        return evaluate(run.prices[a], lo, hi, [], policy)
    part = rows[rows.asset == a]
    if part.empty:
        return evaluate(run.prices[a], lo, hi, [], policy)
    events = label(part, run.prices, policy) if "net" not in part else part
    trades = select(events, 0.0 if threshold is None else threshold, policy, baseline=threshold is None)
    if unit:
        for t in trades:
            t["ret"] /= t["weight"]
            t["weight"] = 1.0
    return evaluate(run.prices[a], lo, hi, trades, policy)


def start_end(frame, first, last):
    times = frame.close_time.to_numpy()
    return int(np.searchsorted(times, first)), int(np.searchsorted(times, last, side="right") - 1)


def legacy(run, parts, number):
    first, last = FOLDS[number]
    segments = [run.proposals(rows, (q, p)) for rows, q, p in [parts[k] for k in ("meta", "cal", "tune")]]
    meta = Meta().fit(*segments, BASE)
    rows, q, p = parts["test"]
    events = run.proposals(rows, (q, p))
    events["probability"] = meta.probability(events)
    raw = rows.assign(side=np.sign(q[:, -1, 2]).astype(int))
    ema = rows.assign(side=rows.baseline)
    result = dict(
        threshold=meta.threshold,
        calibrated=meta.ready,
        candidates=len(events),
        meta_samples=[len(t) for t in segments],
        assets={},
    )
    observed = actual(run, rows)
    for a, name in enumerate(TEST):
        lo, hi = start_end(run.frames[a], first, last)
        scores = benchmark(run, a, lo, hi)

        def test(frame, a=a, lo=lo, hi=hi, **kwargs):
            return barrier_score(run, frame, a, lo, hi, **kwargs)

        scores["ema_barrier_free"] = test(ema, policy=FREE)
        scores["ema_barrier"] = test(ema)
        scores["median_barrier"] = test(raw[raw.side != 0])
        scores["candidates_unit"] = test(events)
        scores["candidates_sized"] = test(events, threshold=0.0)
        scores["accepted_unit"] = test(events, threshold=meta.threshold, unit=True)
        scores["legacy"] = test(events, threshold=meta.threshold)
        local = events[events.asset == a]
        mask = rows.asset.to_numpy() == a
        diagnostics = dict(
            eligible=int(mask.sum()),
            candidates=len(local),
            accepted=int((local.probability > meta.threshold).sum()),
            positive_fraction=float(local.hit.mean()),
            mean_probability=float(local.probability.mean()),
            brier=float(((local.probability - local.hit) ** 2).mean()),
            median_direction=float((q[mask, -1, 2] * observed[mask, -1] > 0).mean()),
            quantiles=calibration(q[mask], observed[mask]),
        )
        result["assets"][name] = dict(scores=scores, diagnostics=diagnostics)
    return result


def forecast_tail(run, method, file, rows):
    """Inference at the last twelve decisions still needs no future close."""
    n = len(run.tapes) if method == "pool" else 2
    net = PatchTST(run.tapes[0].values.shape[1], n, 1)
    net.load_state_dict(torch.load(file, weights_only=True, map_location="cpu"))
    return predict(net, run.tapes, run.keys(rows))[0]


def revised(run, parts, method, number, cache):
    first, last = FOLDS[number]
    cal, q, _ = parts["cal"]
    realized = actual(run, cal)
    offset = corrections(q, realized)
    empirical = np.quantile(realized, LEVELS, axis=0).T
    model, meta = train_payoff(run, len(run.tapes) if method == "pool" else 2, first - TAIL)
    tune, tq, _ = parts["tune"]
    if (
        max(meta["last_label"], int(cal.end.max())) + STEP >= tune.close_time.min()
        or tune.end.max() + STEP >= first
    ):
        raise ValueError("training or tuning label crossed a boundary")
    books = []
    for a in range(2):
        mask = tune.asset.to_numpy() == a
        prior = tune[mask]
        variants = allocations(prior, np.sort(tq[mask] + offset, axis=-1), model)
        books.append(reversal_book(run.prices[a], prior, variants))
    selected, utilities = choose(books)
    result = dict(selected=selected, utilities=utilities, payoff_fit=meta, assets={})
    paths = {"ema": [], "constant": [], "selected": []}
    rows, raw, _ = parts["test"]
    for a, name in enumerate(TEST):
        frame = run.frames[a]
        prices = run.prices[a]
        lo, hi = start_end(frame, first, last)
        window = frame.iloc[lo : hi + 1]
        mask = rows.asset.to_numpy() == a
        observed = actual(run, rows[mask])
        q = raw[mask]
        fixed = np.sort(q + offset, axis=-1)
        if not np.array_equal(rows[mask].i, window.i.iloc[: len(q)]):
            raise ValueError("window mismatch")
        tail = forecast_tail(run, method, cache / f"{method}-{number}.pt", window.iloc[len(q) :])
        all_q = np.concatenate((fixed, np.sort(tail + offset, axis=-1)))
        variants = allocations(window, all_q, model)
        # A control for simple de-risking. Its weight is frozen before the fold opens.
        weight = books[a][selected]["mean_close_allocation"] / books[a]["ema"]["mean_close_allocation"]
        variants["constant"] = np.full(len(window), min(1.0, weight))
        scores = reversal_book(prices, window, variants)
        scores["selected"] = scores[selected]
        for key, streams in paths.items():
            w = variants[selected if key == "selected" else key]
            trade_list = reversal_trades(prices, window, w)
            streams.append(account(prices, lo, hi, trade_list)[0])
        scores["selected_double"] = reversal_book(prices, window, {"pick": variants[selected]}, STRESS)[
            "pick"
        ]
        diag = dict(
            raw=calibration(q, observed),
            adjusted=calibration(fixed, observed),
            empirical=calibration(np.broadcast_to(empirical, q.shape), observed),
            direction=float((fixed[:, -1, 2] * observed[:, -1] > 0).mean()),
        )
        result["assets"][name] = dict(scores=scores, diagnostics=diag)
    result["paired"] = {k: paired_growth(paths["selected"], paths[k]) for k in ("ema", "constant")}
    return result


def reproduce(report):
    original = json.loads(Path(__file__).with_name("results.json").read_text(encoding="utf8"))
    for prev, now in zip(original["folds"], report["folds"], strict=False):
        v1 = now["legacy"]
        if prev["threshold"] != v1["threshold"] or prev["candidates"] != v1["candidates"]:
            raise ValueError("legacy gate mismatch")
        for asset in TEST:
            for before, after in (
                ("baseline", "native"),
                ("ema_barriers", "ema_barrier"),
                ("upgraded", "legacy"),
            ):
                old = prev["assets"][asset]["all"][before]
                new = v1["assets"][asset]["scores"][after]
                if old["trades"] != new["trades"] or abs(old["total_return"] - new["total_return"]) > 1e-10:
                    raise ValueError("legacy trade mismatch")


def compare(run, inventory, cache, methods=SCHEDULES, nfolds=3):
    if inventory != json.loads((cache / "inventory.json").read_text(encoding="utf8")):
        raise ValueError("inputs changed since training")
    data = panel(run)
    report = dict(inputs=inventory, folds=[])
    for number, (first, last) in enumerate(FOLDS[:nfolds]):
        fold = dict(first=first, last=last)
        for method in methods:
            parts, audit = load(run, data, cache, method, number)
            out = (
                legacy(run, parts, number)
                if method == "legacy"
                else revised(run, parts, method, number, cache)
            )
            fold[method] = dict(fit=audit, **out)
            print(number + 1, method, out.get("selected", out.get("threshold")), flush=True)
        report["folds"].append(fold)
    if "legacy" in methods:
        reproduce(report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data"))
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--output", type=Path, default=CACHE / "study.json")
    parser.add_argument("--methods", nargs="+", choices=SCHEDULES, default=SCHEDULES)
    parser.add_argument("--folds", type=int, choices=(1, 2, 3), default=3)
    args = parser.parse_args()
    torch.set_num_threads(2)
    with TemporaryDirectory(dir=args.cache) as tmp:
        run, inventory = build(args.root, tmp)
        try:
            report = compare(run, inventory, args.cache, args.methods, args.folds)
            args.output.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf8")
        finally:
            run.close()


if __name__ == "__main__":
    main()
