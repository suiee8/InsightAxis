"""Dispatch the systemd timer to a fixed in-process entry point."""

import sys
from datetime import UTC, datetime
from pathlib import Path


def dispatch(job, minute):
    if job == "evidence":
        from phase25_tick import scheduled

        scheduled()
    elif job == "pulse" or job == "batch":
        if job == "batch" and minute % 5:
            return
        from phase28_worker import main

        main(job)
    else:
        raise ValueError("Unknown recorder job")


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/research"))
    dispatch(sys.argv[1], datetime.now(UTC).minute)
