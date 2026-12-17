"""Check fill-level accounting independently and measure honest forecast coverage."""

import csv
import json
import math
from collections import defaultdict
from datetime import date

import numpy as np
from confidence_data import OUT as PREVIOUS
from expanded_execution import COST, HIT, RISK, STOPPED
from expanded_history import CRYPTO, METALS, MINUTE, UNTIL, digest
from expanded_inputs import RECENT, TF
from expanded_models import PREDICTIONS, TEST_YEARS, learnable, read_panel
from expanded_scores import STUDY, prediction, screen, write
from quant_archive import DAY, epoch


def read_log(s, tf):
    path = STUDY / f"{s}-{tf}.json"
    raw = path.read_bytes()
    if digest(raw) != path.with_suffix(".sha256").read_text():
        raise ValueError("Changed saved trades")
    return {int(k): rows for k, rows in json.loads(raw).items()}


def close(a, b):
    if not math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-11):
        raise ValueError(f"Cashflow mismatch {a} != {b}")


def verify(trades, earliest, until, events, *, spot, day_only, previous=0):
    wealth = stress = 1.0
    for r in trades:
        time, start, end = r["decision"], r["start"], r["end"]
        if not (
            earliest <= time
            and previous <= time
            and time + MINUTE <= start < end <= until
        ):
            raise ValueError("Invalid trade window")
        if day_only and start // DAY != end // DAY:
            raise ValueError("Unpriced rollover")
        previous = end
        side = r["sign"]
        if side not in (1, -1) or (spot and side != 1):
            raise ValueError("Wrong exchange side")
        price, exit_price, stop = r["entry"], r["exit"], r["stop"]
        if not side * (price - stop) > 0 or not side * (r["target"] - price) > 0:
            raise ValueError("Crossed barrier")
        amount = min(1 / price, RISK / (abs(price - stop) + COST * (price + stop)))
        gross = side * (exit_price - price) * amount
        cost = (price + exit_price) * amount * COST
        carry = 0.0
        for ts, rate, mark in events:
            if start < ts <= end:
                change = -side * amount * mark * rate
                if ts == end or (r["reason"] in (STOPPED, HIT) and ts > end - MINUTE):
                    change = min(change, 0.0)
                carry += change
        close(gross, r["price_return"])
        close(cost, r["friction"])
        close(carry, r["funding"])
        close(gross - cost + carry, r["net"])
        close(gross - 2 * cost + carry, r["stress"])
        wealth *= 1 + gross + carry - cost
        stress *= 1 + gross + carry - 2 * cost
    return previous, 100 * (wealth - 1), 100 * (stress - 1)


def reliability(symbol, tf):
    feed = "dukascopy" if symbol in METALS else "binance"
    audit = json.loads((PREDICTIONS / f"{symbol}-{tf}.json").read_bytes())
    for year in TEST_YEARS:
        scope = RECENT if year == 2026 else feed
        group, sha = read_panel(scope, symbol, tf, year)
        for side in ("long", "short") if symbol in METALS else ("long",):
            scores = prediction(group, sha, symbol, tf, side, year, audit)
            usable = learnable(group, side)
            selected = np.searchsorted(group["t"], usable["t"])
            proof = audit[f"{symbol}-{tf}-{side}-{year}"]
            for name in (
                ("ridge", "boost", "dukascopy")
                if symbol in METALS
                else ("ridge", "boost")
            ):
                prob = scores[name][selected, 1]
                obs = usable["win"]
                variant = proof["short_history"] if name == "dukascopy" else proof
                details = variant["ridge" if name == "dukascopy" else name]
                if (
                    not np.isfinite(prob).all()
                    or np.any((prob < 0) | (prob > 1))
                    or not len(prob)
                ):
                    raise ValueError("Invalid probability sample")
                yield {
                    "symbol": symbol,
                    "tf": tf,
                    "year": year,
                    "side": side,
                    "model": name,
                    "trained": variant["train"],
                    "calibrated": variant["calibration"],
                    "valid_slope": details["valid"],
                    "scored": len(prob),
                    "observed_win_pct": 100 * obs.mean(),
                    "forecast_win_pct": 100 * prob.mean(),
                    "brier": np.mean((prob - obs) ** 2),
                    "prior_brier": np.mean(
                        (details["calibration_win_rate"] - obs) ** 2
                    ),
                }


def block_interval(trades, reference, days, seed=104729):
    """Resample paired log growth in fixed UTC calendar blocks, including no-trade dates."""
    start = epoch(date(2020, 1, 1))
    n = math.ceil((epoch(UNTIL) - start) / (days * DAY))
    v = np.zeros((n, 2))
    for j, records in enumerate([trades, reference]):
        for r in records:
            # Assign all of a position's P&L to the entry decision's calendar block.
            v[(r["decision"] - start) // (days * DAY), j] += math.log1p(r["net"])
    rng = np.random.default_rng(seed)
    draws = np.concatenate(
        [v[rng.integers(n, size=(250, n))].sum(axis=1) for _ in range(40)]
    )
    ret = np.expm1(draws) * 100
    delta = ret[:, 0] - ret[:, 1]
    return {
        "block_days": days,
        "n": n,
        "net_95_pct": np.quantile(ret[:, 0], [0.025, 0.975]).tolist(),
        "paired_95_pp": np.quantile(delta, [0.025, 0.975]).tolist(),
    }


def verify_scope(symbol, tf, annual, marks):
    logs = read_log(symbol, tf)
    prior = defaultdict(int)
    count = 0
    for year, data in logs.items():
        lo = epoch(date(year, 1, 1)) if year < 2026 else epoch(date(2026, 11, 25))
        hi = epoch(UNTIL) if year < 2026 else epoch(date(2026, 12, 17))
        events = (
            marks[symbol + "T"]["funding"] if year == 2026 and symbol in METALS else []
        )
        for name, trades in data.items():
            key = symbol, tf, str(year), name
            r = annual[key]
            prior[name], net, stress = verify(
                trades,
                lo,
                hi,
                events,
                spot=symbol in CRYPTO,
                day_only=year < 2026 and symbol in METALS,
                previous=prior[name],
            )
            close(net, float(r["net_pct"]))
            close(stress, float(r["stress_pct"]))
            if len(trades) != int(r["trades"]) or any(
                x["decision"] >= epoch(date(year + 1, 1, 1)) for x in trades
            ):
                raise ValueError("Counts or calendar drift")
            count += len(trades)
    detail = {}
    for record in screen(logs):
        if record["consistent_history"] and symbol in CRYPTO:

            def history(name):
                return [r for year in range(2020, 2026) for r in logs[year][name]]

            observed = history(record["policy"])
            adverse = np.prod(
                [1 + (min(-RISK, r["net"]) if r["gap"] else r["net"]) for r in observed]
            )
            detail[record["policy"]] = {
                "gaps": sum(x["gap"] for x in observed),
                "adverse_gap_pct": 100 * (adverse - 1),
                "intervals": [
                    block_interval(observed, history("engine"), n) for n in [7, 28, 90]
                ],
            }
    return count, detail


def read_csv(path):
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main():
    rows = read_csv(STUDY / "years.csv")
    annual = {(r["symbol"], r["tf"], r["year"], r["policy"]): r for r in rows}
    if len(annual) != len(rows):
        raise ValueError("Duplicate case")
    marks = json.loads((PREVIOUS / "metals.json").read_bytes())["inputs"]
    detail = {}
    total = 0
    stats = []
    for symbol in CRYPTO + METALS:
        for tf in TF if symbol in METALS else TF[1:]:
            n, summary = verify_scope(symbol, tf, annual, marks)
            total += n
            detail[symbol + "-" + tf] = summary
            stats.extend(reliability(symbol, tf))
    if total != sum(int(x["trades"]) for x in rows):
        raise ValueError("Unmatched rows")
    detail.update(year_cases=len(rows), positions=total)
    (STUDY / "audit.json").write_text(json.dumps(detail, indent=2, allow_nan=False))
    write(STUDY / "calibration.csv", stats)
    print(
        "Verified",
        len(rows),
        "year cases and",
        total,
        "simulated positions",
        flush=True,
    )


if __name__ == "__main__":
    main()
