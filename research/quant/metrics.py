"""Out-of-sample scores. Undefined ratios stay null."""

import numpy as np

from .model import HORIZONS, LEVELS


def performance(returns, trades, annual):
    r = np.asarray(returns)
    t = np.array([trade["ret"] for trade in trades])
    win, loss = t[t > 0], -t[t < 0]
    curve = np.cumprod(np.r_[1.0, 1 + r])
    dd = float((1 - curve / np.maximum.accumulate(curve)).max())
    sd = r.std(ddof=1) if len(r) > 1 else 0.0
    downside = np.sqrt(np.mean(np.minimum(0.0, r) ** 2))
    return dict(
        bars=len(r),
        trades=len(t),
        total_return=float(curve[-1] - 1),
        max_drawdown=dd,
        sharpe=float(r.mean() / sd * np.sqrt(annual)) if sd else None,
        sortino=float(r.mean() / downside * np.sqrt(annual)) if downside else None,
        calmar=float((curve[-1] ** (annual / len(r)) - 1) / dd) if dd else None,
        profit_factor=float(win.sum() / loss.sum()) if len(loss) else None,
        expectancy=float(t.mean()) if len(t) else None,
        win_rate=len(win) / len(t) if len(t) else None,
        payoff_ratio=float(win.mean() / loss.mean()) if len(win) and len(loss) else None,
    )


def calibration(predictions, actual):
    result = {}
    for j, h in enumerate(HORIZONS):
        error = actual[:, j, None] - predictions[:, j]
        losses = np.maximum(np.array(LEVELS) * error, (np.array(LEVELS) - 1) * error)
        result[str(h)] = dict(
            n=len(error),
            pinball=float(losses.mean()),
            coverage=(error <= 0).mean(0).tolist(),
            interval80=float(((error[:, 0] >= 0) & (error[:, -1] <= 0)).mean()),
        )
    return result
