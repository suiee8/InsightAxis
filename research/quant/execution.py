"""One price path for labels, calibration and held-out trading."""

from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Policy:
    horizon: int = 12
    pt: float = 2.0
    sl: float = 1.5
    commission_bps: float = 5.0
    spread_bps: float = 2.0
    impact: float = 0.03
    target_vol: float = 0.005

    def __post_init__(self):
        if (
            self.horizon < 2
            or min(self.pt, self.sl, self.target_vol) <= 0
            or min(self.commission_bps, self.spread_bps, self.impact) < 0
        ):
            raise ValueError("invalid execution policy")


def barrier(prices, i, side, sigma, policy):
    """Decision i. Enter i+1 open, time exit i+h open. Gap fills precede intrabar checks."""
    if side not in (-1, 1) or sigma <= 0 or i < 0 or i + policy.horizon >= len(prices):
        raise ValueError("invalid or censored event")
    start = prices[i + 1, 0]
    pt = start * np.exp(side * policy.pt * sigma)
    sl = start * np.exp(-side * policy.sl * sigma)
    for j in range(i + 1, i + policy.horizon + 1):
        o, h, low, _ = prices[j]
        if side * (o - sl) <= 0:
            exit_price, reason = o, "stop"
        elif side * (o - pt) >= 0:
            exit_price, reason = o, "profit"
        elif j == i + policy.horizon:
            exit_price, reason = o, "time"
        elif low <= sl if side == 1 else h >= sl:
            exit_price, reason = sl, "stop"  # stop first on ambiguous candles
        elif h >= pt if side == 1 else low <= pt:
            exit_price, reason = pt, "profit"
        else:
            continue
        break
    friction = policy.spread_bps / 2e4 + policy.impact * sigma
    entry = start * (1 + side * friction)
    fill = exit_price * (1 - side * friction)
    fee = policy.commission_bps / 1e4
    net = side * (fill / entry - 1) - fee * (1 + fill / entry)
    return dict(hit=int(reason == "profit"), exit=j, reason=reason, entry=entry, fill=fill, net=net)


def label(events, prices, policy):
    results = [barrier(prices[r.asset], r.i, r.side, r.sigma, policy) for r in events.itertuples()]
    return pd.concat([events.reset_index(drop=True), pd.DataFrame(results)], axis=1)


def size(probability, threshold, sigma, policy):
    if probability <= threshold:
        return 0.0
    return min(1.0, probability * policy.target_vol / sigma)


def select(events, threshold, policy, baseline=False):
    """One position per instrument. An exit on bar j permits a new decision at its close."""
    free = {}
    trades = []
    for r in events.sort_values(["asset", "i"]).itertuples():
        if r.i < free.get(r.asset, 0):
            continue
        weight = 1.0 if baseline else size(r.probability, threshold, r.sigma, policy)
        if not weight:
            continue
        free[r.asset] = r.exit
        trades.append(
            dict(
                asset=r.asset,
                i=r.i,
                exit=r.exit,
                side=r.side,
                entry=r.entry,
                regime=r.regime,
                weight=weight,
                ret=weight * r.net,
            )
        )
    return trades


def marks(prices, first, last, trades, policy):
    """Per-bar account returns. Fractional cash allocation stays fixed through each trade."""
    returns = np.zeros(last - first + 1)
    for t in trades:
        i, j = t["i"], t["exit"]
        change = t["side"] * (prices[i + 1 : j, 3] / t["entry"] - 1) - policy.commission_bps / 1e4
        curve = np.maximum(0.0, np.r_[1.0, 1 + t["weight"] * change, 1 + t["ret"]])
        returns[i + 1 - first : j + 1 - first] = np.diff(curve) / np.maximum(1e-12, curve[:-1])
    return returns
