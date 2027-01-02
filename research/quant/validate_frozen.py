"""Offline, read-only evaluation of the two locked EMA policies. No training path."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .sealed_tree import SealedTrees
import numpy as np
import pandas as pd

from .data import aggregate
from .ema_funded import INITIAL, Market, account, legs, sizing
from .experiment import Experiment
from .frozen_data import STEP, load_tape
from .funding import SYMBOLS, digest
from .metrics import performance
from .overlay import BASE, INPUTS, STRESS, reversal_trades

FOLDER = Path(__file__).with_name("frozen")
SEAL = "15c0809076c9f7bd0dfed71d7b69724cb82ff376f31edddf164ad58b6adf4482"


def read_lock(folder=FOLDER):
    raw = (folder / "freeze.json").read_bytes().replace(b"\r\n", b"\n")
    if digest(raw) != SEAL:
        raise ValueError("strategy lock mismatch")
    lock = json.loads(raw)
    for name, expected in lock["sources"].items():
        source = (FOLDER.parents[2] / name).read_bytes().replace(b"\r\n", b"\n")
        # Verify against the original archive, allowing only the reviewed training adapter migration.
        if name in {"research/quant/ema_funded.py", "research/quant/overlay.py"}:
            if source.count(b"from . import training as lgb") != 1:
                raise ValueError("training adapter changed")
            source = source.replace(b"from . import training as lgb", b"import lightgbm as lgb")
        if name == "research/quant/ema_funded.py":
            if source.count(b"model.save_model(str(path))") != 1:
                raise ValueError("checkpoint writer changed")
            source = source.replace(b"model.save_model(str(path))", b"model.booster_.save_model(str(path))")
        if digest(source) != expected:
            raise ValueError("frozen source changed: " + name)
    model = (folder / "ema-2025-02.txt").read_bytes()
    if digest(model) != lock["checkpoint"] or lock["inputs"] != INPUTS:
        raise ValueError("model or feature mismatch")
    if (
        lock["initial"] != INITIAL
        or lock["last_label"] + STEP >= lock["start"]
        or any(getattr(BASE, key) != v for key, v in lock["costs"].items())
    ):
        raise ValueError("invalid testing boundary or costs")
    booster = SealedTrees(model, INPUTS)
    return lock, booster


def decisions(lock, booster, asset, rows):
    """Only decision-time features enter the classifier. EMA side is never modified."""
    logits = booster.predict(rows[INPUTS])
    p = 1 / (1 + np.exp(-np.clip(logits + lock["offset"], -30, 30)))
    w = sizing(p, lock["cutoff"], lock["reference"], lock["power"])[lock["arms"][asset]]
    if not np.isfinite(w).all() or not np.all((w >= 0) & (w <= 1)):
        raise ValueError("invalid allocation")
    if asset == "BTCUSDT" and not np.all(w >= 0.25):
        raise ValueError("BTC must take every EMA signal")
    return p, w


def paired(variant, base):
    """Paired circular resampling of per-bar log growth, jointly in calendar time."""
    d = np.log(variant) - np.log(base)
    block, n = 84, len(d)
    if n < block:
        raise ValueError("too short for the fixed comparison")
    rng = np.random.default_rng(17)
    starts = rng.integers(0, n, (4000, (n + block - 1) // block))
    width = np.minimum(block, n - np.arange(starts.shape[1]) * block)
    run = np.r_[0.0, np.cumsum(np.tile(d, 2))]
    sums = (run[starts + width] - run[starts]).sum(axis=1)
    return dict(log_difference=float(d.sum()), interval975=np.quantile(sums, [0.0125, 0.9875]).tolist())


def replay(market, lo, hi, trades, weights, policy=BASE):
    """Settle derivative cash flows directly from held units, independent of the legacy return kernel."""
    rows = market.rows
    events = market.events
    times = rows.close_time.to_numpy()
    gross = np.ones(hi - lo + 1)
    exposure = np.zeros_like(gross)
    equity = INITIAL
    fees = carry = friction = 0.0
    ledger = []
    for trade, weight in zip(trades, weights, strict=True):
        if weight == 0:
            continue
        i, j, side = trade["i"], trade["exit"], trade["side"]
        start = times[i]
        end = times[j] if trade["terminal"] else times[j - 1]
        # At a reversal the old position settles first. Terminal close precedes the next period.
        active = (events.slot > start) & (events.slot <= end)
        if trade["terminal"]:
            active &= events.slot < end
        held = events.loc[active]
        amount = weight * equity / trade["entry"]
        payout = -side * amount * held.mark.to_numpy() * held.rate.to_numpy()
        flow = np.zeros(j - i)
        np.add.at(flow, np.searchsorted(times, held.slot.to_numpy()) - i - 1, payout)
        fee_in = amount * trade["entry"] * policy.commission_bps / 10000
        fee_out = amount * trade["fill"] * policy.commission_bps / 10000
        marks = np.r_[market.prices[i + 1 : j, 3], trade["fill"]]
        pnl = side * amount * (marks - trade["entry"]) - fee_in + flow.cumsum()
        pnl[-1] -= fee_out
        path = np.r_[equity, equity + pnl]
        if path.min() <= 0:
            raise ValueError("account insolvent")
        gross[i + 1 - lo : j + 1 - lo] *= path[1:] / path[:-1]
        exposure[i + 1 - lo : j - lo + int(trade["terminal"])] = weight
        raw_exit = market.prices[j, 3 if trade["terminal"] else 0]
        cost = side * amount * (trade["entry"] - market.prices[i + 1, 0] + raw_exit - trade["fill"])
        if cost < 0:
            raise ValueError("favorable modeled friction")
        fees += fee_in + fee_out
        carry += payout.sum()
        friction += cost
        ledger.append(
            dict(
                i=i,
                units=amount,
                entry_fill=trade["entry"],
                exit_fill=trade["fill"],
                commission=fee_in + fee_out,
                spread_impact=cost,
                funding=payout.sum(),
                settlements=len(payout),
                pnl=pnl[-1],
                ret=pnl[-1] / equity,
            )
        )
        equity = path[-1]
    if not np.isclose(equity, INITIAL * gross.prod(), rtol=1e-10):
        raise ValueError("bar and trade returns diverged")
    metrics = performance(gross - 1, ledger, 2190)
    metrics.update(
        final_usdt=float(equity),
        commission_usdt=float(fees),
        spread_impact_usdt=float(friction),
        funding_usdt=float(carry),
        mean_allocation=float(exposure.mean()),
        settlements=sum(x["settlements"] for x in ledger),
    )
    return metrics, gross, ledger


def score(symbol, market, lock, booster):
    lo = int(market.rows.close_time.searchsorted(lock["start"], side="right"))
    hi = len(market.rows) - 1
    first = market.rows.close_time.iat[lo]
    rows, trades = legs(market, symbol, first, lock["limit"])
    probs, weights = decisions(lock, booster, symbol, rows)
    stress = reversal_trades(market.prices, market.rows.iloc[lo:], np.ones(hi - lo + 1), STRESS)
    if [(x["i"], x["exit"]) for x in stress] != [(x["i"], x["exit"]) for x in trades]:
        raise ValueError("cost stress must preserve the same signals")
    table, returns, books = {}, {}, {}
    for arm, w in (("ema", np.ones(len(weights))), ("frozen", weights)):
        stats, gross, ledger = replay(market, lo, hi, trades, w)
        check, old, _ = account(market, lo, hi, trades, w)
        np.testing.assert_allclose(gross, old, rtol=1e-11, atol=1e-12)
        if not np.isclose(stats["funding_usdt"], check["funding_usdt"], atol=1e-8):
            raise ValueError("cash ledger failed independent check")
        table[arm] = stats
        table[arm + "_double"] = replay(market, lo, hi, stress, w, STRESS)[0]
        for timing in ("off", "after"):
            table[arm + "_" + timing] = account(market, lo, hi, trades, w, timing)[0]
        returns[arm] = gross
        books[arm] = {t["i"]: t for t in ledger}
    diagnostics = dict(
        skipped=int((weights == 0).sum()),
        reduced=int(((weights > 0) & (weights < 1)).sum()),
        avoided_losses=sum(
            int(w == 0 and books["ema"][t["i"]]["ret"] < 0) for w, t in zip(weights, trades, strict=True)
        ),
        brier=float(np.mean((probs - np.array([t["ret"] < 0 for t in books["ema"].values()])) ** 2)),
    )
    records = []
    for k, t in enumerate(trades):
        i, j = t["i"], t["exit"]
        info = dict(
            asset=symbol,
            decision=market.rows.close_time.iat[i],
            entry_bar=i + 1,
            exit_bar=j,
            exit_time=market.rows.close_time.iat[j if t["terminal"] else j - 1],
            side=t["side"],
            terminal=t["terminal"],
            p_loss=probs[k],
            weight=weights[k],
            entry_fill=t["entry"],
            exit_fill=t["fill"],
        )
        for arm in books:
            for key in ("units", "commission", "spread_impact", "funding", "settlements", "pnl"):
                info[arm + "_" + key] = books[arm].get(i, {}).get(key, 0.0)
        records.append(info)
    closes = market.rows.close_time.iloc[lo:].to_numpy()
    periods = pd.to_datetime(closes - 1, unit="ms", utc=True).strftime("%Y-%m")
    months = []
    for month in periods.unique():
        mask = periods == month
        months.append(
            dict(asset=symbol, month=month, **{k: float(v[mask].prod() - 1) for k, v in returns.items()})
        )
    return (
        dict(metrics=table, diagnostics=diagnostics, paired=paired(returns["frozen"], returns["ema"])),
        records,
        months,
    )


def run(root, out):
    lock, booster = read_lock()
    report = dict(seal=SEAL, inputs={}, assets={})
    trades, monthly = [], []
    with TemporaryDirectory() as tmp:
        engine = Experiment(tmp)
        try:
            for a, symbol in enumerate(SYMBOLS):
                x, events, report["inputs"][symbol] = load_tape(root, symbol, lock)
                context = {tf: aggregate(x, "4h", tf) for tf in engine.higher}
                engine.add_frames(symbol, "crypto", x, context)
                market = Market(engine.frames[a], engine.prices[a], events)
                stats, ledger, months = score(symbol, market, lock, booster)
                report["assets"][symbol] = stats
                trades.extend(ledger)
                monthly.extend(months)
                del market
        finally:
            engine.close()
    out.mkdir(exist_ok=True, parents=True)
    pd.DataFrame(trades).to_csv(out / "trades.csv", index=False, lineterminator="\n")
    pd.DataFrame(monthly).to_csv(out / "monthly.csv", index=False, lineterminator="\n")
    (out / "validation.json").write_text(
        json.dumps(report, allow_nan=False, indent=2) + "\n", encoding="utf8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/quant-research"))
    parser.add_argument("--out", type=Path, default=Path("artifacts/quant-frozen"))
    args = parser.parse_args()
    run(args.root, args.out)
