"""Copy the recorded Phase 10 A1 validation results into the web evidence page."""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "docs/phases"
TARGET = ROOT / "apps/web/src/app/evidence/phase10-validation.json"


def table(path: Path, columns: int) -> list[list[str]]:
    rows = [
        [cell.strip() for cell in line[1:-1].split("|")]
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.startswith("| ")
    ]
    return [row for row in rows if len(row) == columns and re.fullmatch(r"[BH][0-6][\w-]*", row[0])]


def main() -> None:
    results = SOURCE / "phase-10-results.md"
    recovery = SOURCE / "phase-10-recovery.md"
    sensitivity = {row[0]: row[3:6] for row in table(recovery, 6)}
    validation = [row for row in table(results, 16) if row[2] == "validation"]
    if len(sensitivity) != 21 or len(validation) != 21 or {row[0] for row in validation} != sensitivity.keys():
        raise ValueError("Expected the same 21 validation configurations in both Phase 10 reports.")
    a1_section = recovery.read_text(encoding="utf-8").split("## Phase 10 A1 rerun", 1)[1]
    run_id = re.search(r"approved run ID `([^`]+)`", a1_section)
    result_sha = re.search(r"\| `results.json` \| `([a-f0-9]{64})` \|", a1_section)
    if run_id is None or result_sha is None:
        raise ValueError("Phase 10 A1 run ID or result checksum missing.")
    output = {
        "run_id": run_id[1],
        "result_sha256": result_sha[1],
        "report_sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (results, recovery)},
        "validation": [
            {
                "variant": row[0],
                "fingerprint": row[1],
                "trades": int(row[3]),
                "return_pct": row[4],
                "mean_r": row[5] if int(row[3]) >= 30 else None,
                "drawdown_pct": row[9],
                "volatility_pct": row[10],
                "sharpe": row[11],
                "dsr_21": sensitivity[row[0]][0],
                "dsr_42": sensitivity[row[0]][1],
                "pbo": sensitivity[row[0]][2],
            }
            for row in validation
        ],
    }
    content = json.dumps(output, indent=2, ensure_ascii=False) + "\n"
    if "--check" in sys.argv:
        if TARGET.read_text(encoding="utf-8") != content:
            raise SystemExit("The Phase 10 page snapshot is stale.")
    else:
        TARGET.write_text(content, encoding="utf-8")


if __name__ == "__main__":
    main()
