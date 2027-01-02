"""EMA determines side and exit. A classifier may only reject or cut entry exposure."""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from . import training as lgb
import numpy as np
import pandas as pd

from .data import aggregate, archive
from .experiment import Experiment
from .funding import DIRECT, START, STOP, SYMBOLS, digest, settlements
from .metrics import performance
from .overlay import BASE, INPUTS, paired_growth, reversal_trades, trend_rows
from .panel import FOLDS, STEP
from .study import start_end

ARMS = ("ema", "filter", "size", "both")
INITIAL = 10_000.0
STRICT_FIRST = 1719792000000  # 2024-07-01 00:00 UTC


@dataclass
class Market:
    rows: pd.DataFrame
    prices: np.ndarray
    events: pd.DataFrame


def clock(ts):
    return pd.Timestamp(ts, unit="ms", tz="UTC")


def cashflows(market, trade, ordering="before"):
    """Signed per-entry-notional cash flows. Each boundary belongs to at most one position."""
    if ordering not in ("before", "after", "off"):
        raise ValueError("unknown settlement ordering")
    i, j = trade["i"], trade["exit"]
    close = market.rows.close_time.to_numpy()
    slots = market.events.slot.to_numpy()
    after = ordering == "after"
    a = np.searchsorted(slots, close[i], side="left" if after else "right")
    # A terminal liquidation at the last candle close precedes the next funding period.
    if trade["terminal"]:
        b = np.searchsorted(slots, close[j], side="left")
    else:
        b = np.searchsorted(slots, close[j - 1], side="left" if after else "right")
    paid = market.events.iloc[a:b]
    at = np.searchsorted(close, slots[a:b]) + int(after)
    if len(at) and (at.min() <= i or at.max() > j):
        raise ValueError("cash flow outside position")
    amounts = -trade["side"] * paid.mark.to_numpy() * paid.rate.to_numpy() / trade["entry"]
    if ordering == "off":
        amounts = np.zeros_like(amounts)
    return at, amounts, int((~paid.direct).sum())


def legs(market, asset, first, last, training=False):
    lo, hi = start_end(market.rows, first, last)
    rows = market.rows.iloc[lo : hi + 1]
    if not rows.eligible.all():
        raise ValueError("insufficient history for EMA features")
    events = reversal_trades(market.prices, rows, np.ones(len(rows)), liquidate=not training)
    features = trend_rows(market.rows.iloc[[e["i"] for e in events]]).reset_index(drop=True)
    features["asset"] = asset
    features["decision"] = [market.rows.close_time.iat[e["i"]] for e in events]
    if training:
        features["end"] = [market.rows.close_time.iat[e["exit"]] for e in events]
        features["net"] = [e["ret"] + cashflows(market, e)[1].sum() for e in events]
    return features, events


def account(market, lo, hi, trades, weights, ordering="before", details=False):
    """Fund fixed contract units, mark on closes, and compound two fills at each flip."""
    gross = np.ones(hi - lo + 1)
    exposure = np.zeros(len(gross))
    equity = INITIAL
    count = reconstructed = boundary = 0
    record, closed = [], []
    fees = funding = paid = received = movement = 0.0
    for trade, w in zip(trades, weights, strict=True):
        if not 0 <= w <= 1:
            raise ValueError("invalid exposure")
        if w == 0:
            continue
        i, j, side, entry = (trade[k] for k in ("i", "exit", "side", "entry"))
        at, cash, missing = cashflows(market, trade, ordering)
        count += len(at)
        reconstructed += missing
        boundary += int(np.count_nonzero((at == i + 1) if ordering == "after" else (at == j - 1)))
        flow = np.zeros(j - i)
        np.add.at(flow, at - i - 1, cash)
        # Fees are proportional to actual notional on each side. The net exit already includes both.
        marks = side * (market.prices[i + 1 : j, 3] / entry - 1) - BASE.commission_bps / 10000
        curve = np.r_[1.0, 1 + w * (np.r_[marks, trade["ret"]] + flow.cumsum())]
        if curve.min() <= 0:
            raise ValueError("insolvency")
        gross[i + 1 - lo : j + 1 - lo] *= curve[1:] / curve[:-1]
        exposure[i + 1 - lo : j - lo + int(trade["terminal"])] = w
        notional = equity * w
        fee = BASE.commission_bps / 10000
        ratio = trade["fill"] / entry
        commission = notional * fee * (1 + ratio)
        price_pnl = notional * side * (ratio - 1)
        carry = float(notional * cash.sum())
        paid += float(-notional * cash[cash < 0].sum())
        received += float(notional * cash[cash > 0].sum())
        fees += commission
        movement += price_pnl
        funding += carry
        net = float(curve[-1] - 1)
        closed.append({"ret": net})
        if details:
            record.append(
                dict(
                    i=i,
                    weight=float(w),
                    notional=float(notional),
                    units=float(notional / entry),
                    fees=float(commission),
                    funding=carry,
                    events=len(at),
                    reconstructed=missing,
                    pnl=float(equity * net),
                )
            )
        equity *= 1 + net
    if not (
        np.isclose(equity, INITIAL * gross.prod(), rtol=1e-10)
        and np.isclose(equity, INITIAL + movement - fees + funding, rtol=1e-10)
        and np.isclose(received - paid, funding)
    ):
        raise ValueError("account failed reconciliation")
    result = performance(gross - 1, closed, 2190)
    result.update(
        final_equity=float(equity),
        fee_usdt=float(fees),
        price_pnl_usdt=float(movement),
        funding_usdt=float(funding),
        funding_paid=paid,
        funding_received=received,
        settlements=count if ordering != "off" else 0,
        reconstructed=reconstructed if ordering != "off" else 0,
        boundary_events=boundary if ordering != "off" else 0,
        mean_close_allocation=float(exposure.mean()),
    )
    return result, gross, record


def split(history, month):
    """Global UTC time cutoffs across both assets. Only fully realized labels can be used."""
    cal = (clock(month) - pd.DateOffset(months=6)).value // 1_000_000
    tune = (clock(month) - pd.DateOffset(months=3)).value // 1_000_000

    def block(left, right):
        return history[(history.decision >= left) & (history.end + STEP < right)]

    return block(0, cal), block(cal, tune), block(tune, month)


def probability(model, rows, offset):
    raw = model.predict(rows[INPUTS], raw_score=True)
    return 1 / (1 + np.exp(-np.clip(raw + offset, -30, 30)))


def sizing(p, cutoff, reference, power):
    keep = (p <= cutoff).astype(float)
    size = np.clip(((1 - p) / (1 - reference)) ** power, 0.25, 1.0)
    return dict(ema=np.ones_like(p), filter=keep, size=size, both=keep * size)


def fit_month(history, month):
    fit, cal, tune = split(history, month)
    if fit.empty or (fit.net < 0).nunique() != 2 or cal.empty or tune.empty:
        raise ValueError("insufficient mature EMA legs")
    model = lgb.LGBMClassifier(
        n_estimators=60,
        learning_rate=0.04,
        num_leaves=4,
        min_child_samples=8,
        reg_lambda=5.0,
        reg_alpha=0.3,
        n_jobs=1,
        random_state=17,
        verbosity=-1,
    )
    model.fit(fit[INPUTS], (fit.net < 0).astype(int))
    # Intercept-only calibration preserves rank and shrinks the mean loss rate toward 50%.
    target = ((cal.net < 0).sum() + 1) / (len(cal) + 2)
    raw = model.predict(cal[INPUTS], raw_score=True)
    low, high = -20.0, 20.0
    for _ in range(48):
        mid = (low + high) / 2
        if (1 / (1 + np.exp(-raw - mid))).mean() < target:
            low = mid
        else:
            high = mid
    offset = (low + high) / 2
    prior = probability(model, cal, offset)
    reference = float(np.quantile(prior, 0.25))
    risks = probability(model, tune, offset)
    scores = []
    for percentile in (0.70, 0.80, 0.90):
        cutoff = max(0.5, float(np.quantile(prior, percentile)))
        for power in (0.5, 1.0):
            w = sizing(risks, cutoff, reference, power)["both"]
            changes = w * tune.net.to_numpy()
            # Trade-close drawdowns on the immediately preceding completed legs.
            utilities = []
            for asset in SYMBOLS:
                r = changes[tune.asset.to_numpy() == asset]
                if not len(r):
                    raise ValueError("missing tuning asset")
                eq = np.cumprod(np.r_[1.0, 1 + r])
                utilities.append(np.log(eq[-1]) - 0.5 * (1 - eq / np.maximum.accumulate(eq)).max())
            scores.append(
                dict(percentile=percentile, cutoff=cutoff, power=power, score=float(np.mean(utilities)))
            )
    best = max(scores, key=lambda s: s["score"])
    audit = dict(
        month=int(month),
        reference=reference,
        offset=float(offset),
        chosen=best,
        grid=scores,
        samples=[len(x) for x in (fit, cal, tune)],
        starts=[int(x.decision.min()) for x in (fit, cal, tune)],
        ends=[int(x.end.max()) for x in (fit, cal, tune)],
    )
    return model, audit


def apply_month(model, audit, rows):
    best = audit["chosen"]
    p = probability(model, rows, audit["offset"])
    return p, sizing(p, best["cutoff"], audit["reference"], best["power"])


def predictions(rows, models):
    n = len(rows)
    output = pd.DataFrame(index=rows.index, columns=["probability", "threshold", *ARMS], dtype=float)
    months = pd.to_datetime(rows.decision, unit="ms", utc=True).dt.strftime("%Y-%m")
    for month, group in rows.groupby(months):
        model, audit = models[month]
        if audit["ends"][-1] + STEP >= group.decision.min():
            raise ValueError("unsettled selection label")
        p, weights = apply_month(model, audit, group)
        output.loc[group.index, "probability"] = p
        output.loc[group.index, "threshold"] = audit["chosen"]["cutoff"]
        for arm, w in weights.items():
            output.loc[group.index, arm] = w
    if len(output) != n or output.isna().any().any():
        raise ValueError("missing prediction")
    return output


def evaluate(markets, models, first, last, name, ledger):
    paths = {arm: [] for arm in ARMS}
    report = dict(first=first, last=last, assets={})
    for asset, market in markets.items():
        rows, trades = legs(market, asset, first, last)
        pred = predictions(rows, models)
        lo, hi = start_end(market.rows, first, last)
        scores, logs = {}, {}
        for arm in ARMS:
            weights = pred[arm].to_numpy()
            scores[arm], gross, logs[arm] = account(market, lo, hi, trades, weights, details=True)
            paths[arm].append(gross)
            if arm in ("ema", "both"):
                for ordering in ("off", "after"):
                    scores[arm + "_" + ordering] = account(market, lo, hi, trades, weights, ordering)[0]
        if first >= DIRECT and any(s["reconstructed"] for s in scores.values()):
            raise ValueError("reconstructed evaluation event")
        actual = np.array([t["pnl"] for t in logs["ema"]])
        reject = pred["filter"].to_numpy() == 0
        p = pred.probability.to_numpy()
        diag = dict(
            skipped=int(reject.sum()),
            avoided_losses=int((reject & (actual < 0)).sum()),
            missed_wins=int((reject & (actual > 0)).sum()),
            losses=int((actual < 0).sum()),
            brier=float(((p - (actual < 0)) ** 2).mean()),
            predicted_loss=float(p.mean()),
        )
        report["assets"][asset] = dict(scores=scores, diagnostics=diag)
        lookup = {t["i"]: t for t in logs["both"]}
        for k, t in enumerate(trades):
            i, j = t["i"], t["exit"]
            info = lookup.get(i, {})
            ledger.append(
                dict(
                    window=name,
                    asset=asset,
                    decision=int(rows.decision.iat[k]),
                    entry_open=int(market.rows.close_time.iat[i]),
                    exit=int(market.rows.close_time.iat[j if t["terminal"] else j - 1]),
                    terminal=t["terminal"],
                    side=t["side"],
                    entry_fill=t["entry"],
                    exit_fill=t["fill"],
                    p_loss=p[k],
                    threshold=pred.threshold.iat[k],
                    weight=pred.both.iat[k],
                    ema_pnl=actual[k],
                    ema_funding=logs["ema"][k]["funding"],
                    ema_units=logs["ema"][k]["units"],
                    ema_fees=logs["ema"][k]["fees"],
                    ema_events=logs["ema"][k]["events"],
                    ml_pnl=info.get("pnl", 0.0),
                    ml_funding=info.get("funding", 0.0),
                    ml_fees=info.get("fees", 0.0),
                    ml_units=info.get("units", 0.0),
                    ml_events=info.get("events", 0),
                )
            )
    report["paired"] = {arm: paired_growth(paths[arm], paths["ema"]) for arm in ARMS[1:]}
    return report


def backtest(markets, checkpoint_dir=None):
    ledger = []
    result = dict(
        initial_usdt=INITIAL,
        models={},
        windows={},
        features=INPUTS,
        commission_bps=BASE.commission_bps,
        spread_bps=BASE.spread_bps,
        impact=BASE.impact,
    )
    history = []
    for asset, m in markets.items():
        first = int(m.rows.loc[m.rows.eligible, "close_time"].min())
        sample, _ = legs(m, asset, first, STOP, training=True)
        history.append(sample)
    history = pd.concat(history, ignore_index=True).sort_values(["decision", "asset"])
    for mode, start in (("extended", "2023-01-01"), ("direct_only", "2024-07-01")):
        source = history if mode == "extended" else history[history.decision >= DIRECT]
        models = {}
        for date in pd.date_range(start, "2025-02-01", freq="MS", tz="UTC"):
            models[date.strftime("%Y-%m")] = fit_month(source, date.value // 1_000_000)
        if checkpoint_dir:
            folder = checkpoint_dir / mode
            folder.mkdir(parents=True, exist_ok=True)
            for stamp, (model, audit) in models.items():
                path = folder / (stamp + ".txt")
                model.save_model(str(path))
                audit["model_sha256"] = digest(path.read_bytes())
        result["models"][mode] = [audit for _, audit in models.values()]
        windows = (
            {"primary": (DIRECT + STEP, STOP), **{f"prior_{i}": period for i, period in enumerate(FOLDS, 1)}}
            if mode == "extended"
            else {"direct_only": (STRICT_FIRST + STEP, STOP)}
        )
        for name, (first, last) in windows.items():
            result["windows"][name] = evaluate(markets, models, first, last, name, ledger)
    return result, pd.DataFrame(ledger)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data"))
    parser.add_argument("--out", type=Path, default=Path("artifacts/quant-funded"))
    parser.add_argument("--marks", type=Path, default=Path("artifacts/quant-funded/marks"))
    parser.add_argument("--checkpoints", type=Path, default=Path("artifacts/quant-funded/models"))
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp:
        run = Experiment(tmp)
        markets, audit = {}, {}
        try:
            for a, symbol in enumerate(SYMBOLS):
                events, audit[symbol] = settlements(args.root, symbol, args.marks)
                x = archive(args.root / "quant-research/phase23/klines/um", symbol, "4h", START, STOP)
                audit[symbol]["candles_sha256"] = digest(x.to_numpy(dtype="<f8").tobytes())
                run.add_frames(symbol, "crypto", x, {tf: aggregate(x, "4h", tf) for tf in run.higher})
                markets[symbol] = Market(run.frames[a], run.prices[a], events)
            result, ledger = backtest(markets, args.checkpoints)
            result["funding_sources"] = audit
            ledger.to_csv(args.out / "ema-legs.csv", index=False, lineterminator="\n")
            (args.out / "ema-results.json").write_text(
                json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf8"
            )
        finally:
            markets.clear()
            run.close()


if __name__ == "__main__":
    main()
