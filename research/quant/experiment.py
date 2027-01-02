"""Walk-forward research harness. All clocks and split boundaries are shared by assets."""

from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from insightaxis_api.backtest.engine import simulate
from insightaxis_api.backtest.strategies import signal

from .data import MS, aggregate, information_bars, read, validate
from .execution import Policy, label, marks, select, size
from .features import features
from .meta import Meta, candidates, diagnostic
from .metrics import calibration, performance
from .model import HORIZONS, LEVELS, PATTERNS, WINDOW, Tape, corridors, predict, train
from .validation import walk_forward


def mapped(directory, name, values):
    path = Path(directory) / (name + ".npy")
    np.save(path, values, allow_pickle=False)
    return np.load(path, mmap_mode="r")


DEFAULT_POLICY = Policy()


def native_baseline(prices, rows, regime, policy, annual):
    """Repository EMA with its original reversal and liquidation semantics."""
    target = rows.baseline.to_numpy().copy()
    if regime != "all":
        starts = np.r_[True, target[1:] != target[:-1]]
        entry = np.maximum.accumulate(np.where(starts, np.arange(len(target)), 0))
        target[rows.regime.to_numpy()[entry] != regime] = 0
    result = simulate(prices[:, 0], prices[:, 3], target, fee_bps=policy.commission_bps, slippage_bps=2.0)
    returns = np.diff(result.equity) / np.maximum(1e-12, result.equity[:-1])
    return performance(np.r_[0.0, returns], result.trades.to_dicts(), annual)


class Experiment:
    def __init__(self, cache, timeframe="4h", higher=("1d", "1w"), policy=DEFAULT_POLICY, annual=None):
        self.cache = Path(cache)
        self.cache.mkdir(parents=True, exist_ok=True)
        self.tf, self.higher, self.policy = timeframe, higher, policy
        self.annual = annual or 365 * MS["1d"] / MS[timeframe]
        self.tapes, self.prices, self.frames, self.classes = [], [], [], {}
        self.span = max(max(HORIZONS), policy.horizon)
        self.latest = []

    def close(self):
        """Release read-only mappings before deleting a Windows working directory."""
        self.tapes.clear()
        self.prices.clear()
        self.frames.clear()
        self.latest.clear()

    def add(self, root, asset, start, stop, *, continuous=True, clock=None, native=False):
        bars, category = read(root, asset, self.tf, start, stop)
        if continuous:
            validate(bars, MS[self.tf])
        ctx = {}
        for tf in self.higher:
            if MS[tf] <= MS[self.tf]:
                raise ValueError("context must be higher")
            ctx[tf] = read(root, asset, tf, start, stop)[0] if native else aggregate(bars, self.tf, tf)
        if clock:
            bars = information_bars(bars, **clock)
        self.add_frames(asset, category, bars, ctx)

    def add_frames(self, asset, category, bars, context, *, weekly_min=48):
        if tuple(context) != tuple(self.higher) or any(t.asset == asset for t in self.tapes):
            raise ValueError("inconsistent hierarchy or duplicate instrument")
        x, columns = features(bars, context, weekly_min)
        self.latest.append(x.iloc[-1][["counts", "pivots", "diagonals", "pattern"]].to_dict())
        aid = len(self.tapes)

        def store(name, v):
            return mapped(self.cache, f"{aid}-{name}", v)

        values = x[columns].to_numpy(dtype=np.float32)
        valid = np.isfinite(values).all(1)
        # Clip dimensionless extremes without fitting a full-sample scaler.
        values = store("features", np.clip(values, -12, 12))
        kind = self.classes.setdefault(category, len(self.classes))
        tape = Tape(
            asset,
            kind,
            values,
            store("pattern", x.pattern.map(PATTERNS.index).to_numpy(dtype=int)),
            store("close", x.c.to_numpy()),
            store("sigma", x.sigma.to_numpy()),
            store("swings", np.array([next((p.kind for d, p in ps if d == 1), 0) for ps in x.pivots])),
        )
        self.tapes.append(tape)
        self.prices.append(store("prices", x[["o", "h", "l", "c"]].to_numpy()))
        x["baseline"] = signal("ema_cross", {k: x[k].to_numpy() for k in ("o", "h", "l", "c")}, {}, True)
        x["asset"], x["i"] = aid, np.arange(len(x))
        x["eligible"] = pd.Series(valid).rolling(WINDOW).sum().eq(WINDOW)
        x["end"] = x.close_time.shift(-self.span).fillna(2**61).astype(np.int64)
        keep = [
            "asset",
            "i",
            "close_time",
            "end",
            "eligible",
            "baseline",
            "regime",
            "sigma",
            "trend",
            "rsi",
            "innovation",
            "er",
            "adx",
            "hurst",
            "vol_rank",
            "distance",
            "wave_dir",
            "stage",
            "confidence",
            "pattern_dir",
            *(tf + "_trend" for tf in self.higher),
        ]
        self.frames.append(x[keep].copy())

    def split(self, history, embargo):
        times = np.unique(history.close_time)
        if len(times) < 200:
            raise ValueError("insufficient training history after warm-up")
        boundaries = times[(np.array([0.5, 0.75, 0.875]) * len(times)).astype(int)]
        parts = []
        left = times[0]
        for right in boundaries:
            parts.append(history[(history.close_time >= left) & (history.end + embargo < right)])
            left = right
        parts.append(history[history.close_time >= left])
        if any(p.empty for p in parts):
            raise ValueError("empty purged training block")
        return parts

    @staticmethod
    def keys(rows):
        return rows[["asset", "i"]].to_numpy(dtype=np.int64)

    def proposals(self, rows, forecasts):
        events = candidates(rows.reset_index(drop=True), *forecasts)
        return label(events, self.prices, self.policy) if len(events) else events

    def forecast(self, asset):
        """Use the last fold models on the latest closed window with no outcome access."""
        a = next(i for i, t in enumerate(self.tapes) if t.asset == asset)
        rows = self.frames[a].tail(1)
        r = rows.iloc[0]
        if not r.eligible or r.close_time <= self.fit_end:
            raise ValueError("unavailable out-of-sample window")
        q, swing = predict(self.net, self.tapes, self.keys(rows), self.adapter)
        setups = candidates(rows, q, swing)
        threshold = self.classifier.threshold
        chance = None
        weight = 0.0
        if len(setups) and self.classifier.ready:
            chance = float(self.classifier.probability(setups)[0])
            weight = float(setups.side.iat[0] * size(chance, threshold, r.sigma, self.policy))
        return dict(
            asset=asset,
            close_time=int(r.close_time),
            regime=r.regime,
            prices=corridors(self.tapes[a].close[-1], r.sigma, q[0]).tolist(),
            next_high=float(swing[0]),
            probability=chance,
            threshold=threshold,
            target_weight=weight,
            **self.latest[a],
        )

    def run(self, initial, test, epochs=3, rolling=False, embargo=None, adapter=None):
        if epochs < 1:
            raise ValueError("at least one training epoch required")
        torch.set_num_threads(2)
        embargo = MS[self.tf] if embargo is None else embargo
        data = (
            pd.concat(self.frames, ignore_index=True)
            .sort_values(["close_time", "asset"])
            .reset_index(drop=True)
        )
        clock = np.unique(data.close_time)
        folds = []
        summary = dict(
            timeframe=self.tf,
            context=list(self.higher),
            policy=asdict(self.policy),
            levels=LEVELS,
            horizons=HORIZONS,
            epochs=epochs,
            annual=self.annual,
            rolling=rolling,
            embargo_ms=embargo,
            initial=initial,
            test=test,
            folds=folds,
        )
        splits = walk_forward(data.close_time, data.end, initial, test, embargo, rolling)
        for number, (fit, hold) in enumerate(splits):
            first = int(clock[initial + number * test])
            last = int(clock[initial + (number + 1) * test - 1])
            history = data.iloc[fit]
            base, tree, cal, tune = self.split(history[history.eligible], embargo)
            score = data.iloc[hold]
            score = score[score.eligible].reset_index(drop=True)
            if score.empty or set(base.asset) != set(range(len(self.tapes))):
                raise ValueError("missing training or eligible evaluation data")
            print("Fold", number + 1, "training rows", len(base), flush=True)
            net = train(self.tapes, self.keys(base), epochs)
            blocks = []
            for part in (tree, cal, tune):
                blocks.append(self.proposals(part, predict(net, self.tapes, self.keys(part), adapter)))
            classifier = Meta().fit(*blocks, self.policy)
            keys = self.keys(score)
            q, swing = predict(net, self.tapes, keys, adapter)
            actual = np.stack([self.tapes[a].targets(i)[0] for a, i in keys])
            events = self.proposals(score, (q, swing))
            if len(events):
                events["probability"] = classifier.probability(events)
            ema = score.loc[score.baseline != 0, ["asset", "i", "sigma", "regime", "baseline"]]
            original = label(ema.rename(columns={"baseline": "side"}), self.prices, self.policy)
            systems = {
                "ema_barriers": select(original, 0, self.policy, True),
                "upgraded": select(events, classifier.threshold, self.policy) if len(events) else [],
            }
            report = dict(
                start=first,
                stop=last,
                train=len(base),
                last_train_label=int(tune.end.max()),
                meta_samples=[len(b) for b in blocks],
                purged_cv=diagnostic(blocks[0], [f.close_time.to_numpy() for f in self.frames], embargo),
                threshold=classifier.threshold,
                candidates=len(events),
                calibrated=classifier.ready,
                assets={},
            )
            if classifier.ready and len(events):
                report["brier"] = float(((events.probability - events.hit) ** 2).mean())
            for a, tape in enumerate(self.tapes):
                mask = score.asset.to_numpy() == a
                if not mask.any():
                    continue
                group = report["assets"][tape.asset] = {}
                idx = np.flatnonzero(mask)[-1]
                i = keys[idx, 1]
                group["last_forecast"] = dict(
                    close_time=int(score.close_time.iat[idx]),
                    spot=float(tape.close[i]),
                    prices=corridors(tape.close[i], tape.sigma[i], q[idx]).tolist(),
                    next_high=float(swing[idx]),
                )
                times = self.frames[a].close_time.to_numpy()
                lo, hi = np.searchsorted(times, first), np.searchsorted(times, last, side="right") - 1
                for regime in ("all", "range", "trend", "stress"):
                    subset = mask if regime == "all" else mask & (score.regime.to_numpy() == regime)
                    if not subset.any():
                        continue
                    result = group[regime] = {"forecast": calibration(q[subset], actual[subset])}
                    result["baseline"] = native_baseline(
                        self.prices[a][lo : hi + 1],
                        self.frames[a].iloc[lo : hi + 1],
                        regime,
                        self.policy,
                        self.annual,
                    )
                    for system, trades in systems.items():
                        chosen = [
                            t
                            for t in trades
                            if t["asset"] == a and (regime == "all" or t["regime"] == regime)
                        ]
                        ret = marks(self.prices[a], lo, hi, chosen, self.policy)
                        result[system] = performance(ret, chosen, self.annual)
            print("Threshold", classifier.threshold, "trades", len(systems["upgraded"]), flush=True)
            folds.append(report)
            self.net, self.classifier = net, classifier
            self.fit_end, self.adapter = int(tune.end.max()), adapter
        if not folds:
            raise ValueError("no complete evaluation folds")
        return summary
