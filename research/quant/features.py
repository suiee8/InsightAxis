"""Only backward-looking transformations. Label construction lives outside this module."""

import numpy as np
import pandas as pd
import talib

from .data import align, validate
from .structure import detect

CHANNELS = [
    "ret_z",
    "frac_z",
    "innovation",
    "slope",
    "body",
    "upper",
    "lower",
    "breakout",
    "volume_z",
    "sigma",
    "er",
    "adx",
    "hurst",
    "vol_rank",
    "trend",
    "rsi",
    "support",
    "resistance",
    "swing",
    "pip",
    "pattern_dir",
    "distance",
    "wave_dir",
    "confidence",
    "stage",
    "degree",
]
CONTEXT = ["trend", "support", "resistance", "wave_dir", "confidence", "degree"]


def kalman(log_price, variance):
    """Local level filter. Process noise adapts to past volatility, measurement to current jitter."""
    level, error = log_price[0], variance[0]
    result = []
    for i, observation in enumerate(log_price):
        predicted = error + 0.12 * variance[max(i - 1, 0)]
        gain = predicted / (predicted + variance[i])
        level += gain * (observation - level)
        error = (1 - gain) * predicted
        result.append(level)
    return np.asarray(result)


def fracdiff(x, d=0.4, width=48):
    weights = np.ones(width)
    for k in range(1, width):
        weights[k] = weights[k - 1] * (k - 1 - d) / k
    # Remove the residual DC component of the finite kernel.
    weights[-1] -= weights.sum()
    return pd.Series(x).rolling(width).apply(lambda y: np.dot(y, weights[::-1]), raw=True)


def hurst(x):
    """Rolling log-scale slope of increment dispersion at lags 2, 4, 8 and 16."""
    scales = np.array([np.log(x.diff(k).rolling(64).std().clip(lower=1e-10)) for k in (2, 4, 8, 16)])
    return pd.Series(
        ((-1.5 * scales[0] - 0.5 * scales[1]) + (0.5 * scales[2] + 1.5 * scales[3])) / (5 * np.log(2))
    ).clip(0, 1)


def local(bars, zone_min=48):
    x = validate(bars)
    c, h, low = x.c, x.h, x.l
    logp = np.log(c)
    r = logp.diff().fillna(0.0)
    variance = r.pow(2).ewm(span=32, adjust=False).mean().clip(lower=1e-12)
    x["sigma"] = np.sqrt(variance)
    x["ret_z"] = r / x.sigma
    x["frac_z"] = fracdiff(logp) / x.sigma
    x["kalman"] = np.exp(kalman(logp.to_numpy(), variance.to_numpy()))
    x["atr"] = np.maximum(talib.ATR(h, low, c, 14), c * 1e-8)
    x["innovation"] = (c - x.kalman) / x.atr
    x["slope"] = x.kalman.diff(6) / x.atr
    x["body"] = (c - x.o) / x.atr
    x["upper"] = (h - np.maximum(c, x.o)) / x.atr
    x["lower"] = (np.minimum(c, x.o) - low) / x.atr
    x["support_price"] = low.shift().rolling(48, min_periods=zone_min).min()
    x["resistance_price"] = h.shift().rolling(48, min_periods=zone_min).max()
    x["support"] = (c - x.support_price) / x.atr
    x["resistance"] = (x.resistance_price - c) / x.atr
    x["breakout"] = x.support.clip(upper=0) - x.resistance.clip(upper=0)
    v = np.log1p(x.v)
    prior = v.shift().rolling(24)
    x["volume_z"] = (v - prior.mean()) / prior.std().clip(lower=0.01)
    x["expansion"] = (x.volume_z >= 1.0) | ((h - low) >= 1.35 * x.atr.shift())
    x["rsi"] = (talib.RSI(c, 14) - 50) / 50
    x["adx"] = talib.ADX(h, low, c, 14) / 100
    x["er"] = logp.diff(20).abs() / r.abs().rolling(20).sum().clip(lower=1e-10)
    x["hurst"] = hurst(logp)
    x["vol_rank"] = x.sigma.rolling(96).rank(pct=True)
    trending = (x.er >= 0.24) & (x.adx >= 0.18) & (x.hurst >= 0.40)
    x["trend"] = np.where(trending, np.sign(x.slope), 0.0)
    x["regime"] = np.where(trending, "trend", "range")
    x.loc[x.vol_rank >= 0.95, "regime"] = "stress"
    x.loc[x.vol_rank.isna(), "regime"] = "warmup"
    x.loc[x.regime != "trend", "trend"] = 0.0
    return pd.concat([x, detect(x)], axis=1)


def features(bars, higher, weekly_min=48):
    x = local(bars)
    columns = CHANNELS.copy()
    for name, frame in higher.items():
        ctx = local(frame, weekly_min if name == "1w" else 48)
        x = align(x, ctx[["close_time", *CONTEXT, "support_price", "resistance_price"]], name)
        for zone, sign in (("support", 1), ("resistance", -1)):
            x[name + "_" + zone] = sign * (x.c - x[name + "_" + zone + "_price"]) / x.atr
        columns.extend(name + "_" + k for k in CONTEXT)
    return x, columns
