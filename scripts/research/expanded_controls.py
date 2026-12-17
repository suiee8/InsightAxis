"""Timing and exposure diagnostics for the unchanged four-hour spot breakout."""

import json
from datetime import date

import numpy as np
from expanded_audit import close, read_log
from expanded_execution import (
    COST,
    END_TIME,
    ENTRY_TIME,
    HIT,
    NET,
    RISK,
    STOPPED,
    STRESS,
)
from expanded_history import CRYPTO, MINUTE, UNTIL
from expanded_inputs import minute_data
from expanded_models import read_panel
from expanded_replay import BENCH
from expanded_scores import STUDY, account, execute, summary
from native_sensitivity import raw_year
from numba import njit
from quant_archive import DAY, INTERVALS, epoch

START = date(2020, 1, 1)
YEARS = range(2020, 2026)


@njit(cache=True)
def shifted_year(decisions, signal, positions, offsets, state):
    """Rotate entry signals on the eligible clock. Reapply one-position and fill rules."""
    for k, offset in enumerate(offsets):
        free, wealth, stress, n = state[k]
        for i, stamp in enumerate(decisions):
            if stamp < free or not signal[(i - offset) % len(signal)]:
                continue
            trade = positions[i]
            if not trade[ENTRY_TIME]:
                continue
            n += 1
            free = trade[END_TIME]
            wealth *= 1 + trade[NET]
            stress *= 1 + trade[STRESS]
        state[k, 0] = free
        state[k, 1] = wealth
        state[k, 2] = stress
        state[k, 3] = n


def rotations(symbol, base, n=5000):
    rng = np.random.default_rng(104729)
    # The fixed zero-shift replay must equal the separately logged result.
    state = np.tile(np.array([0.0, 1.0, 1.0, 0.0]), (n + 1, 1))
    for year in YEARS:
        group, _ = read_panel("binance", symbol, "4h", year)
        eligible = group["active"]
        signal = group["rules"][eligible, 0] == 1
        offsets = np.r_[0, rng.integers(1, len(signal), size=n)]
        shifted_year(
            group["t"][eligible], signal, group["long"][eligible], offsets, state
        )
    close(state[0, 3], base["trades"])
    close((state[0, 1] - 1) * 100, base["net_pct"])
    close((state[0, 2] - 1) * 100, base["stress_pct"])
    controls = 100 * (state[1:, 1] - 1)
    return {
        "draws": n,
        "net_2_5_50_97_5_pct": np.percentile(controls, [2.5, 50, 97.5]).tolist(),
        "at_least_as_high": int((controls >= base["net_pct"]).sum()),
        "median_trades": float(np.median(state[1:, 3])),
    }


def drawdown(path):
    wealth = np.asarray(path)
    return 100 * (1 - wealth / np.maximum.accumulate(wealth)).max()


def passive(prices):
    """Buy with cash including fees. Mark the proceeds available after sale."""
    return np.r_[1.0, prices / prices[0] * ((1 - COST) / (1 + COST))]


def rebalance(prices, fraction):
    """Rebalance at daily opens. The comparison fraction is estimated ex post."""
    wealth = [1.0]
    cash, units = 1.0, 0.0
    for price in prices[:-1]:
        value = price * units
        gap = fraction * (cash + value) - value
        # Match risk weight on post-cost equity.
        amount = gap / (1 + np.sign(gap) * fraction * COST)
        cash -= amount + abs(amount) * COST
        units += amount / price
        wealth.append(cash + units * price * (1 - COST))
    wealth.append(cash + units * prices[-1] * (1 - COST))
    return np.asarray(wealth)


def risk_path(symbol, logs):
    equity, exposure = 1.0, 0.0
    values = [np.ones(1)]
    prices = []
    for year in YEARS:
        full = raw_year(symbol, year)
        daily = full[
            (full[:, 0] % DAY == 0) & (full[:, 0] < epoch(date(year + 1, 1, 1)))
        ]
        prices.extend(daily[:, 1])
        if year == 2025:
            prices.append(full[-1, 4])
        minutes = minute_data(
            "binance", symbol, date(year, 1, 1), min(UNTIL, date(year + 1, 2, 1))
        )
        for trade in logs[year]["breakout"]:
            entry, stop = trade["entry"], trade["stop"]
            units = min(1 / entry, RISK / (entry - stop + COST * (entry + stop)))
            exposure += units * entry * (trade["end"] - trade["start"])
            end = trade["end"] - (MINUTE if trade["reason"] in (STOPPED, HIT) else 0)
            first, last = np.searchsorted(minutes[:, 0], [trade["start"], end])
            close(minutes[first, 1], entry)
            marks = minutes[first:last, 4]
            # Exit bars with a stop or target cannot be marked after execution.
            values.append(
                equity * (1 + units * (marks - entry - COST * (marks + entry)))
            )
            equity *= 1 + trade["net"]
            values.append(np.array([equity]))
    if len(prices) != (UNTIL - START).days + 1:
        raise ValueError("Missing daily price")
    fraction = exposure / (epoch(UNTIL) - epoch(START))
    hold = passive(np.asarray(prices))
    matched = rebalance(prices, fraction)
    return {
        "fraction_pct": float(100 * fraction),
        "minute_marked_drawdown_pct": drawdown(np.concatenate(values)),
        "passive_net_pct": 100 * (hold[-1] - 1),
        "passive_daily_drawdown_pct": drawdown(hold),
        "fractional_daily_net_pct": 100 * (matched[-1] - 1),
        "fractional_daily_drawdown_pct": drawdown(matched),
    }


def common_clock(symbol):
    """Require the engine's 120 closed bars and room for its full expiry on both sides."""
    step = INTERVALS["4h"]
    blocks = json.loads((BENCH / f"{symbol}-4h.json").read_bytes())["blocks"]
    choices = ("engine", "breakout")
    accounts = {name: account() for name in choices}
    by_year = {name: [] for name in choices}
    count = 0
    for year in YEARS:
        group, _ = read_panel("binance", symbol, "4h", year)
        t = group["t"]
        mask = np.zeros(len(t), dtype=bool)
        for block in blocks:
            mask |= (block["first"] + 120 * step <= t) & (t <= block["end"])
        mask &= group["active"] & (t + MINUTE + 48 * step < epoch(UNTIL))
        count += int(mask.sum())
        for name in choices:
            signals = mask if name == "engine" else mask & (group["rules"][:, 0] == 1)
            by_year[name].append(execute(group, name, signals, None, accounts[name]))
    return {
        "decisions": count,
        **{
            name: {
                **summary([r for part in parts for r in part]),
                "annual": [summary(part)["net_pct"] for part in parts],
            }
            for name, parts in by_year.items()
        },
    }


def main():
    report = {}
    for symbol in CRYPTO:
        logs = read_log(symbol, "4h")
        sample = [row for year in YEARS for row in logs[year]["breakout"]]
        report[symbol] = {
            "timing": rotations(symbol, summary(sample)),
            "exposure": risk_path(symbol, logs),
            "same_decision_clock": common_clock(symbol),
        }
        print(symbol, report[symbol], flush=True)
    (STUDY / "controls.json").write_text(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
