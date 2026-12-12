"""Publish a digest-bound, development-only report. Never change a prior trial."""

import json
from collections import Counter
from pathlib import Path

from ma1_models import DB, ROOT, PRIOR, INVENTORY, scope, digest, jobs, verified, adjust
from insightaxis_api.ledger.store import LedgerStore

FAMILY = "a028f3eb1661cead8d7a2ff5dcc3b3e25853d7925de61d6a5868050ba1509f0d"


def publish():
    if digest(scope()) != FAMILY:
        raise ValueError("changed registered code")
    specs = jobs(FAMILY)
    prior = verified(f"report-{PRIOR}.json", PRIOR)
    results = {}
    store = LedgerStore(DB)
    try:
        if store.learning_trials(1)["n"] != len(specs) + len(prior["specs"]):
            raise ValueError("unexpected family")
        for k, s in specs.items():
            if store.learning_trial(k)[0] != s:
                raise ValueError("registration mismatch")
            r = json.loads((ROOT / f"score-{k}.json").read_bytes())
            if r["trial"] != k:
                raise ValueError("checkpoint mismatch")
            results[k] = r
        n = adjust(prior["specs"] | specs, prior["results"] | results)
        for k, r in results.items():
            store.finish_learning_trial(k, r)
            if store.learning_trial(k)[1] != r:
                raise ValueError("result changed")
        report = dict(
            family=FAMILY,
            parent=PRIOR,
            inputs=INVENTORY,
            specs=specs,
            results=results,
            comparisons=n,
            previous=prior["results"],
        )
        sha = digest(report)
        tmp = ROOT / "report.tmp"
        tmp.write_text(json.dumps(report, sort_keys=True, allow_nan=False))
        tmp.replace(ROOT / f"report-{sha}.json")
    finally:
        store.close()
    summary = Counter((specs[k]["model"], r["reason"]) for k, r in results.items())
    lines = [
        "# Phase 24 model report",
        "",
        "**Unvalidated: paper trading only.** No new challenger is enabled. Historical evidence is development only.",
        "",
        f"Family `{FAMILY}` · report `{sha}` · [inventory](MODEL-COVERAGE.md) · [design](MODEL-DESIGN.md).",
        "",
        f"191 new trials plus 436 preserved attempts. Holm covers {n} tests including missing references at p = 1. "
        "Barrier descriptions reserve two slots each without making an inferential improvement claim. Earlier tests were recomputed in the combined artifact. Only observations recorded forward after registration can confirm a new model.",
        "",
        f"Peak single Python scoring worker {max(r['peak'] for r in results.values()):.2f} MiB excluding coordinator and Node. All series end before 12 December 2026 UTC.",
        "",
        "## Disabled trials and descriptive estimates",
        "",
        "| Model | Count | Gate or limitation |",
        "| --- | ---: | --- |",
    ]
    for (m, reason), count in sorted(summary.items()):
        lines.append(f"| {m} | {count} | {reason} |")
    lines += [
        "",
        "## Forecast comparisons",
        "",
        "Loss reduction is reference minus model. Positive values favor the model. Kalman uses squared log-price errors for its RMSE gate. HAR uses QLIKE. Excursion models use pinball loss.",
        "",
        "| Contract | Interval | Model / horizon | Reference | n | Reduction [95%] | Raw p | Holm p |",
        "| --- | --- | --- | --- | ---: | --- | ---: | ---: |",
    ]

    def pvalue(p):
        return f"{p:.5g}" if p else "below precision"

    for k, r in results.items():
        s = specs[k]
        for metric in ("tests", "MSE"):
            for ref, t in r.get(metric, {}).items():
                low, high = t["interval"]
                lines.append(
                    f"| {s['symbol']} | {s['timeframe']} | {s['model']} / {s['horizon']} | {ref} {metric if metric == 'MSE' else ''} | {t['n']} | {t['improvement']:.6g} [{low:.6g}, {high:.6g}] | {pvalue(t['p'])} | {pvalue(t['adjusted'])} |"
                )
    lines += [
        "",
        "## Historical barriers",
        "",
        "Entry is the first open strictly following a decision. One ATR risk with TP1 at the stated multiple. Outcomes expire at 48 bars. Stop wins ties. Hit rate includes conservative ties. Net R excludes ambiguous or funding-incomparable outcomes. Deduct 10 bp fees and 2 bp slippage each side and include signed settlement funding. Intervals use 2,000 moving-block draws over seven-day UTC blocks. Dashes indicate inadequate support. The full artifact includes MAE and MFE distributions in ATR units.",
        "",
        "| Contract | Interval | Side | TP1 | n | Hit rate [95%] | Comparable | Net R [95%] | MAE / MFE medians |",
        "| --- | --- | --- | ---: | ---: | --- | ---: | --- | --- |",
    ]

    def fmt(r, key, band):
        if key not in r:
            return "—"
        value = f"{r[key]:.4f}"
        if r.get(band):
            value += f" [{r[band][0]:.4f}, {r[band][1]:.4f}]"
        return value

    for k, r in results.items():
        s = specs[k]
        if s["model"] == "barrier" and r.get("n"):
            lines.append(
                f"| {s['symbol']} | {s['timeframe']} | {s['side']} | {s['multiple']} | {r['n']} | {fmt(r, 'probability', 'interval')} | {r['matched']} | {fmt(r, 'expected', 'bound')} | {r['mae'][2]:.3f} / {r['mfe'][2]:.3f} |"
            )
    lines += [
        "",
        "## Interpretation",
        "",
        "OLS, ridge, ARIMA and VAR lost to zero and mean forecasts in the [prior study](MODEL-COMPARISONS.md). They are retired. [Previous report](MODEL-REPORT-PHASE23.md).",
    ]
    lines += [
        "",
        "Of 191 new attempts, 16 produced forecast comparisons and 56 produced descriptive barrier summaries. Seven Kalman forecasts cleared the numerical checks (BTC 5m, 15m and 1h, plus ETH through 4h). BTC 4h missed a gate. No matching registered paired strategy replay establishes a net benefit. All remain disabled.",
        "",
        "No forecaster displaced EWMA. The 679-day verified daily tail is shorter than the GARCH, GJR and HMM fit plus embargo and scoring windows. The broader PCA study was screened out before peer acquisition because the required metals history alone is too short. The crypto ratio failed its half-life gate. No classifier met support for timestamped OI and funding in all three blocks. Rearrangement removed raw crossings, but both excursion models still failed secondary checks on both crypto 5m series.",
        "",
        "**No demonstrated improvement in expected net R after costs.** Of 56 barrier summaries, 44 had comparable net intervals. All 44 means and lower bounds were negative. The other 12 lack interval support. Only 20 of the 56 had complete historical blocks and minimum counts. These are descriptive estimates, including partial histories, with no forward confirmation. EWMA is a baseline, not an enabled challenger.",
    ]
    Path("docs/MODEL-REPORT.md").write_text(
        "\n".join(lines) + "\n", encoding="utf8", newline="\n"
    )
    print(
        sha,
        n,
        len(results),
        sum("tests" in r for r in results.values()),
        sum("bound" in r for r in results.values()),
        sum(bool(r.get("bound") and r["bound"][0] > 0) for r in results.values()),
    )


if __name__ == "__main__":
    publish()
