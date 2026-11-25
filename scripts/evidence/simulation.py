"""Offline Phase 10 execution. App and ledger behavior are unchanged."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np
import talib
from binance_import import STEPS
from metrics import Trade

DAY = STEPS["1d"]
MONDAY_OFFSET = 4  # 1970-01-05 is the first UTC Monday after the epoch.
FEE = 0.001
SLIPPAGE = 0.0002


@dataclass(frozen=True)
class Variant:
    id: str
    family: str
    timeframe: str
    rule: str


@dataclass(frozen=True)
class Plan:
    side: int
    entry: float
    stop: float
    target: float | None
    invalidation: float | None = None
    confluence: int = 0
    weight: float = 1.0


@dataclass(frozen=True)
class CandleSeries:
    symbol: str
    market: str
    timeframe: str
    ts: np.ndarray
    o: np.ndarray
    h: np.ndarray
    low: np.ndarray
    c: np.ndarray
    v: np.ndarray
    bv: np.ndarray

    @property
    def name(self) -> str:
        return f"{self.market}:{self.symbol}"

    def ts_index(self, ts: int) -> int:
        return int(np.searchsorted(self.ts, ts))


@dataclass(frozen=True)
class Costs:
    multiplier: float = 1
    target_first: bool = False

    @property
    def fee(self) -> float:
        return FEE * self.multiplier

    def fill(self, raw: float, side: int) -> float:
        return raw * (1 + side * SLIPPAGE * self.multiplier)


@dataclass
class Position:
    plan: Plan
    quantity: float
    opened_day: int
    entry_fill: float
    initial_risk: float
    stop: float
    entry_equity: float
    bars_held: int = 0

    def unrealized(self, price: float) -> float:
        return self.plan.side * self.quantity * (price - self.entry_fill)


@dataclass(frozen=True)
class Result:
    returns: np.ndarray
    contributions: dict[str, np.ndarray]
    trades: list[Trade]
    skipped: dict[str, int]


def rolling_volatility(closes: np.ndarray, length: int) -> np.ndarray:
    out = np.full(len(closes), np.nan)
    if len(closes) > length:
        samples = np.lib.stride_tricks.sliding_window_view(
            closes[1:] / closes[:-1] - 1, length
        )
        out[length:] = samples.std(axis=1, ddof=1)
    return out


def benchmark_plans(
    series: CandleSeries, rule: str
) -> tuple[dict[int, Plan], set[int]]:
    ts, c = series.ts, series.c
    step = STEPS[series.timeframe]
    atr = talib.ATR(series.h, series.low, c, timeperiod=14)
    vol = rolling_volatility(c, 30) * np.sqrt(365 * DAY / step)
    if rule == "don":
        crossover = np.array(
            [c[i] > np.max(series.h[i - 20 : i]) for i in range(20, len(c))]
        )
        entries = np.flatnonzero(crossover) + 20
        exits = set()
    else:
        fast, slow = talib.EMA(c, timeperiod=20), talib.EMA(c, timeperiod=50)
        entries = np.flatnonzero((fast[1:] > slow[1:]) & (fast[:-1] <= slow[:-1])) + 1
        exits = set(
            map(
                int,
                ts[np.flatnonzero((fast[1:] < slow[1:]) & (fast[:-1] >= slow[:-1])) + 1]
                + step,
            )
        )
    plans = {
        int(ts[i] + step): Plan(
            1, c[i], c[i] - 3 * atr[i], None, weight=min(1.0, 0.10 / vol[i])
        )
        for i in entries
        if np.isfinite(vol[i]) and vol[i] > 0 and np.isfinite(atr[i]) and atr[i] > 0
    }
    return plans, exits


def higher_ema(
    daily: CandleSeries, timeframe: str
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    if timeframe == "4h":
        return daily.ts + DAY, daily.c, talib.EMA(daily.c, timeperiod=50)
    first_monday = int(np.flatnonzero((daily.ts // DAY - MONDAY_OFFSET) % 7 == 0)[0])
    sunday = np.arange(first_monday + 6, len(daily.c), 7)
    return (
        daily.ts[sunday] + DAY,
        daily.c[sunday],
        talib.EMA(daily.c[sunday], timeperiod=13),
    )


def filtered_plans(
    series: CandleSeries,
    daily: CandleSeries,
    source: dict[int, Plan],
    rule: str,
) -> dict[int, Plan]:
    if rule == "B3":
        return source
    step = STEPS[series.timeframe]
    atr = (
        talib.ATR(series.h, series.low, series.c, timeperiod=14)
        if rule == "H2"
        else None
    )
    adx = (
        talib.ADX(series.h, series.low, series.c, timeperiod=14)
        if rule == "H4"
        else None
    )
    htf = higher_ema(daily, series.timeframe) if rule == "H3" else None
    result = {}
    for close, plan in source.items():
        i = series.ts_index(close - step)
        risk = abs(plan.entry - plan.stop)
        if rule == "H1" and 2 * (FEE + SLIPPAGE) * plan.entry > 0.25 * risk:
            continue
        if atr is not None and (not np.isfinite(atr[i]) or risk < atr[i]):
            continue
        if adx is not None and (not np.isfinite(adx[i]) or adx[i] < 25):
            continue
        if htf is not None:
            dates, closes, ema = htf
            j = int(np.searchsorted(dates, close, side="right")) - 1
            if j < 1 or not (
                plan.side * (ema[j] - ema[j - 1]) > 0
                and plan.side * (closes[j] - ema[j]) > 0
            ):
                continue
        if rule == "H5" and plan.confluence < 2:
            continue
        if rule == "H6":
            plan = Plan(
                plan.side,
                plan.entry,
                plan.stop,
                None,
                plan.invalidation,
                plan.confluence,
            )
        result[close] = plan
    return result


def gap_stop(position: Position, opening: float) -> bool:
    return position.plan.side * (opening - position.stop) <= 0


def intrabar_exit(
    position: Position,
    high: float,
    low: float,
    target_first: bool,
) -> tuple[float, str] | None:
    long = position.plan.side == 1
    stop_hit = low <= position.stop if long else high >= position.stop
    t = position.plan.target
    target_hit = t is not None and (high >= t if long else low <= t)
    if stop_hit and not (target_first and target_hit):
        return position.stop, "stop"
    if target_hit:
        return t, "target"
    return None


def funding_per_bar(
    series: CandleSeries,
    funding_ts: np.ndarray,
    price_times_rate: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    step = STEPS[series.timeframe]
    before = np.searchsorted(funding_ts, series.ts, side="left")
    after = np.searchsorted(funding_ts, series.ts, side="right")
    end = np.searchsorted(funding_ts, series.ts + step, side="left")
    prefix = np.concatenate(([0.0], np.cumsum(price_times_rate)))
    return prefix[after] - prefix[before], prefix[end] - prefix[after]


def simulate_sleeve(
    series: CandleSeries,
    variant: Variant,
    plans: dict[int, Plan],
    sell_signals: set[int],
    funding: tuple[np.ndarray, np.ndarray],
    start: int,
    end: int,
    costs: Costs,
) -> tuple[np.ndarray, list[Trade], dict[str, int]]:
    cash = 1.0
    position = None
    pending_exit = None
    trades: list[Trade] = []
    skipped = {"gap_entry": 0, "spot_short": 0}
    first, last = series.ts_index(start), series.ts_index(end) - 1
    day_marks = np.ones((end - start) // DAY)
    is_engine = variant.family == "ENGINE"
    trailing = 3 if variant.family == "B1" else 2 if variant.rule == "H6" else 0
    atr = talib.ATR(series.h, series.low, series.c, timeperiod=14) if trailing else None

    def close(raw_price: float, reason: str) -> None:
        nonlocal cash, position
        assert position is not None
        fill = costs.fill(raw_price, -position.plan.side)
        cash = max(
            0.0, cash + position.unrealized(fill) - position.quantity * fill * costs.fee
        )
        pnl = cash - position.entry_equity
        trades.append(
            Trade(
                series.name,
                position.opened_day,
                pnl / position.initial_risk,
                pnl,
                reason,
            )
        )
        position = None

    for i in range(first, last + 1):
        ts, opening = int(series.ts[i]), float(series.o[i])
        can_enter = position is None
        if position is not None:
            cash -= position.plan.side * position.quantity * funding[0][i]
            if gap_stop(position, opening):
                close(opening, "stop_gap")
            elif i == last:
                close(opening, "segment")
            elif pending_exit or ts in sell_signals:
                close(opening, pending_exit or "bearish_cross")
        pending_exit = None
        plan = plans.get(ts)
        if variant.family == "B0" and i == first:
            plan = Plan(1, opening, 0.0, None)
        if plan is not None and can_enter and i != last and cash > 0:
            if plan.side < 0 and series.market == "spot":
                skipped["spot_short"] += 1
            elif plan.side * (opening - plan.stop) <= 0 or (
                plan.target is not None and plan.side * (plan.target - opening) <= 0
            ):
                skipped["gap_entry"] += 1
            else:
                fill = costs.fill(opening, plan.side)
                quantity = cash * plan.weight / (fill * (1 + costs.fee))
                position = Position(
                    plan,
                    quantity,
                    ts // DAY,
                    fill,
                    quantity * abs(opening - plan.stop),
                    plan.stop,
                    cash,
                )
                cash -= quantity * fill * costs.fee
        if position is not None:
            cash -= position.plan.side * position.quantity * funding[1][i]
            touch = intrabar_exit(
                position, series.h[i], series.low[i], costs.target_first
            )
            if touch is not None:
                close(*touch)
        if position is not None:
            close_price = series.c[i]
            position.bars_held += 1
            invalidation = position.plan.invalidation
            if (
                invalidation is not None
                and position.plan.side * (close_price - invalidation) < 0
            ):
                pending_exit = "invalidation"
            elif is_engine and position.bars_held >= 48:
                pending_exit = "48_bar_review"
            if atr is not None and np.isfinite(atr[i]):
                side = position.plan.side
                updated = close_price - side * trailing * atr[i]
                if side * (updated - position.stop) > 0:
                    position.stop = updated
        equity = max(
            0.0,
            cash + (position.unrealized(series.c[i]) if position is not None else 0),
        )
        day_marks[(ts - start) // DAY] = equity
    return day_marks, trades, skipped


def returns_from_equity(equity: np.ndarray, first: float = 1.0) -> np.ndarray:
    previous = np.concatenate(([first], equity[:-1]))
    return np.divide(
        equity - previous, previous, out=np.zeros_like(equity), where=previous > 0
    )


def sleeves(
    instruments: dict[str, CandleSeries],
    variant: Variant,
    plans: dict,
    exits: dict,
    funding: dict,
    start: int,
    end: int,
    costs: Costs,
) -> Result:
    marks, trades, skipped = {}, [], {}
    for name, series in instruments.items():
        mark, finished, counts = simulate_sleeve(
            series,
            variant,
            plans.get(name, {}),
            exits.get(name, set()),
            funding[name],
            start,
            end,
            costs,
        )
        marks[name] = mark
        trades.extend(finished)
        skipped[name] = counts
    total = np.sum(list(marks.values()), axis=0)
    previous = np.concatenate(([float(len(marks))], total[:-1]))
    contributions = {
        name: np.divide(
            equity - np.concatenate(([1.0], equity[:-1])),
            previous,
            out=np.zeros_like(equity),
            where=previous > 0,
        )
        for name, equity in marks.items()
    }
    return Result(
        returns_from_equity(total, len(marks)), contributions, trades, skipped
    )


@dataclass
class Lot:
    units: float
    entry_day: int
    unit_cost: float
    unit_notional: float


def momentum_portfolio(
    instruments: dict[str, CandleSeries],
    inverse_vol: bool,
    start: int,
    end: int,
    costs: Costs,
) -> Result:
    names = sorted(n for n, series in instruments.items() if series.market == "spot")
    daily = [instruments[n] for n in names]
    opens, closes = (
        np.stack([getattr(s, col) for s in daily], axis=1) for col in ("o", "c")
    )
    volatility = np.stack([rolling_volatility(s.c, 30) for s in daily], axis=1)
    first, last = daily[0].ts_index(start), daily[0].ts_index(end) - 1
    lots: list[list[Lot]] = [[] for _ in names]
    units = np.zeros(len(names))
    previous_marks = np.zeros(len(names))
    previous_total = cash = 1.0
    changes = np.zeros((last - first + 1, len(names)))
    trades: list[Trade] = []
    daily_returns = []

    def sell(column: int, quantity: float, fill: float, outcome: str) -> None:
        proceeds = fill * (1 - costs.fee)
        remaining = quantity
        while remaining > 1e-13 and lots[column]:
            lot = lots[column][0]
            used = min(remaining, lot.units)
            pnl = (proceeds - lot.unit_cost) * used
            trades.append(
                Trade(
                    names[column],
                    lot.entry_day,
                    pnl / (used * lot.unit_notional),
                    pnl,
                    outcome,
                )
            )
            lot.units -= used
            remaining -= used
            if lot.units <= 1e-13:
                lots[column].pop(0)

    for i in range(first, last + 1):
        day = int(daily[0].ts[i]) // DAY
        opening = opens[i]
        invested = np.zeros(len(names))
        if i == last or (day - MONDAY_OFFSET) % 7 == 0:
            weights = np.zeros(len(names))
            if i != last:
                returns = closes[i - 1] / closes[i - 91] - 1
                ordered = sorted(
                    range(len(names)), key=lambda col: (-returns[col], names[col])
                )
                eligible = [
                    col
                    for col in ordered
                    if not inverse_vol or volatility[i - 1, col] > 0
                ][:3]
                for col in eligible:
                    weights[col] = 1 / volatility[i - 1, col] if inverse_vol else 1
                if weights.sum():
                    weights /= weights.sum()
            equity = cash + float(units @ opening)
            delta = weights * equity / opening - units
            selling, buying = np.maximum(-delta, 0), np.maximum(delta, 0)
            for col in np.flatnonzero(selling > 1e-13):
                sold = selling[col]
                fill = costs.fill(opening[col], -1)
                sell(col, sold, fill, "segment" if i == last else "rebalance")
                proceeds = fill * sold * (1 - costs.fee)
                cash += proceeds
                invested[col] -= proceeds
                units[col] -= sold
            buy_fills = costs.fill(opening, 1)
            needed = float(buying @ buy_fills) * (1 + costs.fee)
            if needed > cash and needed > 0:
                buying *= max(0.0, cash) / needed
            for col in np.flatnonzero(buying > 1e-13):
                bought = buying[col]
                fill = buy_fills[col]
                unit_cost = fill * (1 + costs.fee)
                lots[col].append(Lot(bought, day, unit_cost, fill))
                expense = unit_cost * bought
                cash -= expense
                invested[col] += expense
                units[col] += bought
        marks = units * closes[i]
        total = cash + float(marks.sum())
        changes[i - first] = (marks - previous_marks - invested) / previous_total
        daily_returns.append(total / previous_total - 1)
        previous_marks, previous_total = marks, total
    return Result(
        np.asarray(daily_returns), dict(zip(names, changes.T, strict=True)), trades, {}
    )


def regime_series(btc: CandleSeries, start: int, end: int) -> np.ndarray:
    days = np.arange(start, end, DAY)
    i = np.searchsorted(btc.ts + DAY, days, side="right") - 1
    regime = np.full(len(days), "unavailable", dtype="<U11")
    valid = i >= 60
    change = btc.c[i[valid]] / btc.c[i[valid] - 60] - 1
    regime[valid] = np.where(
        change > 0.15, "bull", np.where(change < -0.15, "bear", "sideways")
    )
    return regime


def date_label(day: int) -> str:
    return date.fromordinal(date(1970, 1, 1).toordinal() + day).isoformat()
