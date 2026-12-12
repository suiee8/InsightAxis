"""Combine original scores and registered corrections without updating historical rows."""

import json
import math
from datetime import UTC, datetime
from pathlib import Path

from model_metrics import DAY, decision, holm
from recover_diagnostics import INPUT, PARENT, ROOT, digest, parent, schedule, verified

FAMILY = "1bfdbae20fee0312143d4c5b0d0c330b0de68ac208d46f758f1238eb837a6dc2"
AUDIT = "e198a026dc6565a789293f9c40d080e181fa043790f9b2c9e941b51e8657f42a"


def adjust(specs, results):
    raw = {}
    for k, s in specs.items():
        r = results[k]
        name = s["model"]
        n = {"HMM2": 1, "HMM3": 1, "MAE": 1, "MFE": 1, "OU": 1, "boost": 3}.get(name, 2)
        counts = {"tests": n}
        if name in ("OLS", "ridge", "VAR", "ARIMA", "GARCH", "GJR", "HAR"):
            counts["MSE"] = 2
        for group, count in counts.items():
            tests = r.get(group, {})
            if tests and len(tests) != count:
                raise ValueError("incomplete comparisons")
            for j in range(count):
                raw[k, group, j] = list(tests.values())[j]["p"] if tests else 1.0
        if name == "VAR":
            # Reserve both directions at every scheduled weekly refit, even
            # for failed VAR jobs. No access to observations for calendar math.
            start = s["validation_end"] - 360 * DAY
            weekday = datetime.fromtimestamp(start / 1000, UTC).weekday()
            weeks = math.ceil((360 + weekday) / 7)
            pairs = r.get("granger", [])
            if pairs and len(pairs) != weeks:
                raise ValueError("unexpected Granger refit count")
            for j in range(weeks):
                for direction in range(2):
                    raw[k, "lag", j, direction] = pairs[j][direction] if pairs else 1.0
    adjusted = holm(raw)
    for k, r in results.items():
        for group in ("tests", "MSE"):
            for j, test in enumerate(r.get(group, {}).values()):
                test["adjusted"] = adjusted[k, group, j]
        if r.get("granger"):
            r["granger_adjusted"] = [
                [adjusted[k, "lag", j, d] for d in (0, 1)]
                for j in range(len(r["granger"]))
            ]
        if r.get("tests"):
            r["reason"] = (
                decision(r["tests"], r["threshold"])
                if r["guard"]
                else "secondary gate failed"
            )
        r.update(status="disabled", valid=False, value=None, uncertainty=None)
    return len(raw)


def display_p(p):
    # NormalDist.cdf saturates in the extreme lower tail.
    return "below numerical resolution" if p == 0 else f"{p:.6g}"


def publish():
    from insightaxis_api.ledger.store import LedgerStore

    data = parent()
    scope = verified(f"family-{FAMILY}.json", FAMILY)
    audit = verified(f"audit-{AUDIT}.json", AUDIT)
    expected, jobs = schedule(data, scope["prices"])
    if scope != expected or audit["parent"] != PARENT:
        raise ValueError("unverified correction")
    specs, results = data["specs"], data["results"]
    store = LedgerStore(ROOT / "trials.sqlite")
    try:
        if store.learning_trials(1)["n"] != len(specs) + len(jobs):
            raise ValueError("unexpected trial family")
        for k, s in jobs.items():
            if (store.learning_trial(k) or [None])[0] != s:
                raise ValueError("unknown correction")
            r = json.loads((ROOT / f"score-{k}.json").read_bytes())
            if "tests" in r and (
                len(r["refits"]) != 52
                or sum(w["n"] for w in r["refits"]) != 103680
                or any(
                    t["n"] != 103680 or t["days"] != 360 for t in r["tests"].values()
                )
                or r["worker_peak_mib"] > 256
                or r["worker_peak_mib"] - r["baseline_mib"] > 128
            ):
                raise ValueError("incomplete fit or budget breach")
            specs[k], results[k] = s, r
        count = adjust(specs, results)
        report = {
            "family": FAMILY,
            "parent": PARENT,
            "inputs": INPUT,
            "audit": AUDIT,
            "specs": specs,
            "results": results,
            "comparisons": count,
        }
        sha = digest(report)
        for k in jobs:
            store.finish_learning_trial(k, results[k])
            if store.learning_trial(k)[1] != results[k]:
                raise ValueError("changed checkpoint")
        path = ROOT / f"report-{sha}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(report, sort_keys=True, allow_nan=False))
        tmp.replace(path)
        print(
            sha, len(specs), count, sum(bool(r.get("tests")) for r in results.values())
        )
        lines = [
            "# Phase 23 corrected comparisons",
            "",
            f"Report `{sha}` · family `{FAMILY}` · audit `{AUDIT}`.",
            "",
            f"{len(specs)} registrations · {count} Holm tests · [scope and exclusions](MODEL-RECOVERY.md).",
            "Binance USD-M, early era. Positive differences favor the model. Intervals use 2,000 paired calendar-block draws. No trading results are inferred.",
            "",
            "| Contract | Interval | Model / horizon | Metric | Reference | n | Base | Fit | Difference [95%] | Raw p | Holm p |",
            "| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: |",
        ]
        for k in sorted(
            results,
            key=lambda key: (
                specs[key]["symbol"],
                specs[key]["model"],
                specs[key]["horizon"],
            ),
        ):
            r, s = results[k], specs[k]
            if k in jobs:
                print(
                    s["symbol"],
                    s["model"],
                    r["reason"],
                    r.get("lag"),
                    r.get("tracking"),
                    r["worker_peak_mib"],
                    r["baseline_mib"],
                    max(w.get("seconds", 0) for w in r["refits"]),
                )
            for group in ("tests", "MSE"):
                metric = (
                    "MSE"
                    if group == "MSE"
                    else {
                        "Kalman": "MSE",
                        "HAR": "QLIKE",
                        "MFE": "pinball",
                        "MAE": "pinball",
                    }.get(s["model"], "MAE")
                )
                for ref, t in sorted(r.get(group, {}).items()):
                    low, high = t["interval"]
                    lines.append(
                        f"| {s['symbol']} | {s['timeframe']} | {s['model']} / {s['horizon']} | {metric} | {ref} | {t['n']} | "
                        f"{t['base']:.6g} | {t['model']:.6g} | {t['improvement']:.6g} [{low:.6g}, {high:.6g}] | {display_p(t['p'])} | {display_p(t['adjusted'])} |"
                    )
        Path("docs/MODEL-COMPARISONS.md").write_text(
            "\n".join(lines) + "\n", encoding="utf8", newline="\n"
        )
    finally:
        store.close()


if __name__ == "__main__":
    publish()
