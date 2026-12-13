"""Descriptive statistics for completed forward reviews. Never select a policy."""

import sqlite3

import numpy as np
from model_metrics import paired
from phase25_forward import ROOT, atomic, checked, journal, now
from phase25_replay import MS


def summary(records, spec):
    review = records.get((0, "review"))
    if not review or review["missed"]:
        return None
    scores = review["diagnostic"]
    if "net_r" not in scores or "stress_r" not in scores:
        return None
    valid = []
    for (t, kind), outcome in records.items():
        if kind != "settlement":
            continue
        ref, alt = outcome["arms"][:2]
        if any(a["net_r"] is None or a.get("ambiguous") for a in (ref, alt)):
            continue
        valid.append((t, alt))
    if len(valid) != scores["n"]:
        raise ValueError("Review support drift")
    bounds = spec["forward"]
    width = (bounds[1] - bounds[0]) // MS
    fills = [(t, a) for t, a in valid if a["acted"]]
    net = np.array([a["net_r"] for _, a in fills])
    gain = net[net > 0].sum()
    loss = -net[net < 0].sum()
    low, high = scores["net_r"]["interval"]
    metrics = {
        "net": f"{net.mean():.3f}",
        "cost": f"{np.mean([a['cost_r'] for _, a in fills]):.3f}",
        "funding": f"{np.mean([a['funding_r'] for _, a in fills]):.3f}",
        "drawdown": f"{scores['drawdown'][1]:.2%}",
        "stress": f"{np.mean([a['stress_r'] for _, a in fills]):.3f}",
        "paired": f"{low:.3f} to {high:.3f}",
    }
    if loss > 0:
        metrics["factor"] = f"{gain / loss:.2f}"
    days = [(t - bounds[0]) // MS for t, _ in fills]
    wins = (net > 0).astype(float)
    if (
        len(set(days)) >= 30
        and min(np.bincount(np.asarray(days) // width, minlength=3)) >= 30
    ):
        a, b = paired(
            days, wins, np.zeros(len(days)), width=width, horizon=max(1, width // 36)
        )["interval"]
        metrics["win"] = f"{wins.mean():.1%} ({a:.1%}–{b:.1%})"
    return metrics


def refresh(report):
    data = checked(ROOT / "progress.json")
    rows = {(r["symbol"], r["tf"]): r for r in data["rows"]}
    clock = now()
    db = sqlite3.connect(
        (ROOT / "forward.sqlite").resolve().as_uri() + "?mode=ro", uri=True
    )
    try:
        for trial in report["trials"]:
            spec = trial["spec"]
            row = rows[spec["symbol"], spec["timeframe"]]
            row["forwardStart"] = spec["forward"][0]
            row["reviewAt"] = spec["forward"][-1]
            if row["status"] == "Data unavailable" or clock < row["forwardStart"]:
                continue
            if clock < row["reviewAt"]:
                row.update(
                    status="Testing",
                    reason="Forward evidence collection in progress. No interim qualification.",
                )
                continue
            records = journal(db, trial["id"])
            metrics = summary(records, spec)
            if metrics:
                row.update(
                    metrics=metrics,
                    status="Failed",
                    reason="Forward diagnostic only. No qualified calibrated classifier.",
                )
            else:
                row.update(
                    status="Insufficient evidence",
                    reason="No complete supported forward comparison.",
                )
    finally:
        db.close()
    atomic(ROOT / "progress.json", data)
