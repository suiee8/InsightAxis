"""Offline migration verification and live health check. Run at the project root."""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path("scripts/research").resolve()))
from datetime import UTC, datetime

from forward_health import inspect
from phase25_runtime import HERE, digest, registered_family
from phase25_tick import AMENDMENT, RUNTIME
from phase28_data import ROOT, now, read
from phase28_learning import build, snapshot


def live_issues(trials=()):
    issues = []
    for job, seconds in (("recorder", 180), ("pulse", 180), ("batch", 900)):
        health = read(ROOT / (job + "-health.json"), {})
        age = now() - (health.get("ok") or 0)
        if health.get("error") or not 0 <= age <= 1000 * seconds:
            issues.append(job)
        if job == "recorder" and (health.get("detail") or "").startswith(
            "Capture unavailable"
        ):
            report = read(ROOT.parent / "phase25/last-capture-errors.json", {})
            # A prior failure report stays on disk after recovery. Only identify
            # markets from the failing attempt, never an earlier observation.
            if 0 < (health.get("attempt") or 0) <= report.get("at", 0) <= now():
                for trial in trials:
                    reason = report.get("errors", {}).get(trial["id"])
                    if reason:
                        issues.append(f"{trial['symbol']} {trial['tf']}: {reason}")
    for job in ("pulse", "batch"):
        state = read(ROOT / (job + ".json"))
        if not isinstance(state, dict) or not isinstance(state.get("problems"), list):
            issues.append(job + " state missing or invalid")
            continue
        issues.extend(state["problems"])
        if job == "batch":
            backlog = state.get("backlog")
            if type(backlog) is not int or backlog < 0:
                issues.append("invalid backlog")
            elif backlog:
                issues.append("backlog")
    return issues


def daily_check(day):
    report = read(ROOT / "research-checks.json", {})
    if report.get("day") != str(day):
        return None
    result = report["experiment"]["result"]
    restore = report["restore"]
    if (
        result["end_exclusive"] != str(day)
        or result["promotion"] is not False
        or restore["backup"] != f"{day}.sqlite"
        or restore["verified"] <= 0
    ):
        return None
    count = sum(m["scored"] for m in result["markets"].values())
    if count == 0:
        return None
    return {
        "day": report["day"],
        "verified_backup_entries": restore["verified"],
        "excluded_symbol_days": len(result["excluded"]),
        "forecast_count": count,
    }


def check(live=False, daily=False):
    registered_family()
    for name, expected in {**AMENDMENT, "phase25_runtime.py": RUNTIME}.items():
        if digest((HERE / name).read_bytes()) != expected:
            raise ValueError("Unverified dependency " + name)
    result = inspect()
    trials = result["trials"]
    summary = {k: sum(t[k] for t in trials) for k in ("captured", "missed", "settled")}
    summary["blocked"] = sum(bool(t["blocked"]) for t in trials)
    snap = snapshot(ROOT, now())
    if not snap or snap[2] != "current":
        raise ValueError("Missing current learning snapshot")
    doc = snap[0]
    if not live:
        end = datetime.fromtimestamp(doc["cutoff"] / 1000, UTC).date()
        replay = build(end)
        for k in ("cells", "coverage", "metrics"):
            if replay[k] != doc[k]:
                raise ValueError("Learning rebuild differs in " + k)
    scores = [
        v for pair in doc["publishedScores"].values() for v in pair.values() if v["n"]
    ]
    summary["scored"] = n = sum(x["n"] for x in scores)
    for k in ("brier", "baseline"):
        summary[k] = sum(x[k] * x["n"] for x in scores) / n if n else None
    summary["gaps"] = sum(len(v["gaps"]) for v in doc["coverage"].values())
    summary["issues"] = []
    if live:
        summary["issues"] = live_issues(trials)
    if daily:
        summary["research"] = daily_check(
            datetime.fromtimestamp(doc["cutoff"] / 1000, UTC).date()
        )
        if not summary["research"]:
            summary["issues"].append("daily evaluation or restore missing")
    print(json.dumps(summary, indent=2))
    return int(bool(summary["blocked"] or summary["gaps"] or summary["issues"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--daily", action="store_true")
    args = parser.parse_args()
    sys.exit(check(args.live, args.daily))
