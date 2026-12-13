"""Lightweight scheduler entry point. Skip expensive imports when nothing is due."""

import hashlib
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path("data/quant-research/phase25")
FAMILY = "0a80979ca2f2842bc233080a3fc7aab656cd7480a06c3102396d453c73a406e3"


def tick():
    report = json.loads(Path("docs/phase25.json").read_bytes())
    encoded = json.dumps(report["family"], sort_keys=True, allow_nan=False).encode()
    if hashlib.sha256(encoded).hexdigest() != FAMILY:
        raise ValueError("Unexpected registration")
    day = datetime.now(UTC).date()
    state = ROOT / "last-collection.json"
    previous = json.loads(state.read_bytes()) if state.exists() else {}
    first = min(t["spec"]["forward"][0] for t in report["trials"])
    if previous.get("day") == str(day) and time.time() * 1000 < first:
        return
    for name in (
        "POLARS_MAX_THREADS",
        "OPENBLAS_NUM_THREADS",
        "MKL_NUM_THREADS",
        "OMP_NUM_THREADS",
    ):
        os.environ[name] = "1"
    from phase25_data import DAY, END, SYMBOLS
    from phase25_display import refresh
    from phase25_forward import collect

    # A pass stages at most one symbol after publishing its coverage.
    # Mark the day complete only on a subsequent pass that saw every receipt.
    complete = day == END or all(
        (ROOT / f"{s}-{day - DAY}.json").exists() for s in SYMBOLS
    )
    collect()
    refresh(report)
    if complete:
        tmp = state.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"day": str(day), "completed": datetime.now(UTC).isoformat()})
        )
        tmp.replace(state)


if __name__ == "__main__":
    tick()
