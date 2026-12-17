"""Check receipts and export only aggregate results from the expanded study."""

import json
from collections import Counter
from datetime import date
from pathlib import Path

from confidence_data import OUT as PREVIOUS
from expanded_audit import close, read_csv, read_log, verify
from expanded_history import CRYPTO, METALS, OUT, UNTIL, digest
from expanded_inputs import TF, years
from expanded_models import PANELS, PREDICTIONS, TEST_YEARS
from expanded_scores import STUDY, screen, write
from quant_archive import epoch

DOCS = Path("docs")


def read(path):
    return json.loads(path.read_bytes())


def training_receipts(symbol, tf):
    """Match each annual training receipt to the exact panels still on disk."""
    proof = read(PREDICTIONS / f"{symbol}-{tf}.json")
    checks = {}
    for feed in ("binance",) if symbol in CRYPTO else ("oanda", "dukascopy"):
        index = read(PANELS / f"{feed}-{symbol}.json")
        for yr in years(feed):
            key = f"{feed}-{symbol}-{tf}-{yr}"
            sha = digest((PANELS / (key + ".npz")).read_bytes())
            if sha != index[key] or yr in checks:
                raise ValueError("Changed or overlapping training panel")
            checks[yr] = sha
    for year in TEST_YEARS:
        for side in ("long",) if symbol in CRYPTO else ("long", "short"):
            detail = proof[f"{symbol}-{tf}-{side}-{year}"]
            if detail["history"] != {str(y): v for y, v in checks.items() if y < year}:
                raise ValueError("Mismatched training hashes")
    return len(checks)


def swing_audit():
    rows = read_csv(OUT / "swing/exchange.csv")
    events = read(PREVIOUS / "metals.json")["inputs"]
    total = 0
    for row in rows:
        s, year, h, policy = [row[f] for f in ("symbol", "year", "hours", "policy")]
        file = OUT / "swing" / f"{s}-{year}-{h}-{policy}.json"
        trades = read(file)
        recent = year == "2026"
        if s not in CRYPTO and not recent:
            raise ValueError("Overnight proxy exposure")
        _, net, stress = verify(
            trades,
            epoch(date(2026, 11, 25) if recent else date(int(year), 1, 1)),
            epoch(date(2026, 12, 17) if recent else UNTIL),
            events[s + "T"]["funding"] if s in METALS else [],
            spot=s in CRYPTO,
            day_only=False,
        )
        close(net, float(row["net_pct"]))
        close(stress, float(row["stress_pct"]))
        close(len(trades), int(row["trades"]))
        total += len(trades)
    return {"cases": len(rows), "positions": total}


def main():
    annual = read_csv(STUDY / "years.csv")
    cases = read_csv(STUDY / "screen.csv")
    audit = read(STUDY / "audit.json")
    coverage = read(STUDY / "paths.json")
    by_year = Counter()
    for r in annual:
        by_year[f"{r['symbol']}-{r['tf']}-{r['year']}"] += int(r["trades"])
    if (
        dict(by_year) != coverage
        or sum(coverage.values()) != audit["positions"]
        or len(annual) != audit["year_cases"]
    ):
        raise ValueError("Incomplete path checks")
    expected = []
    panels = 0
    for s in CRYPTO + METALS:
        for tf in TF if s in METALS else TF[1:]:
            panels += training_receipts(s, tf)
            expected.extend(
                {"symbol": s, "tf": tf, **{k: str(v) for k, v in row.items()}}
                for row in screen(read_log(s, tf))
            )
    if cases != expected:
        raise ValueError("Saved selection differs from fill-level decisions")
    length = read_csv(STUDY / "length.csv")
    if len(length) != 4 * len(coverage):
        raise ValueError("Incomplete paired study")
    evidence = {
        "audit": audit,
        "verified_training_panels": panels,
        "swing_audit": swing_audit(),
        "controls": read(STUDY / "controls.json"),
        "other_venues": read(OUT / "external/external.json"),
        "sensitivity": {
            p.stem: read(p) for p in sorted((OUT / "native").glob("*-stress.json"))
        },
    }
    exports = {
        "results": cases,
        "years": annual,
        "length": length,
        "calibration": read_csv(STUDY / "calibration.csv"),
        "external": read_csv(OUT / "external/ablation.csv"),
        "swing": read_csv(OUT / "swing/exchange.csv"),
        "swing-forecasts": read_csv(OUT / "swing/forecasts.csv"),
    }
    for name, rows in exports.items():
        write(DOCS / f"expanded-{name}.csv", rows)
    (DOCS / "expanded-controls.json").write_text(
        json.dumps(evidence, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print("Checked", panels, "training panels and", len(cases), "policy comparisons.")
    print(
        "Historical passes",
        sum(x["consistent_history"] == "True" for x in cases),
        "Final passes",
        sum(x["passed_screen"] == "True" for x in cases),
    )
    print("Swing", evidence["swing_audit"])


if __name__ == "__main__":
    main()
