"""The systemd template runs at second four, once per minute, without overlap."""

import os
import sys
from datetime import UTC, datetime

job = sys.argv[1]
if job == "batch" and datetime.now(UTC).minute % 5:
    sys.exit(0)
args = {
    "batch": ["scripts/research/phase28_worker.py", "batch"],
    "pulse": ["scripts/research/phase28_worker.py", "pulse"],
    "evidence": ["scripts/research/phase25_tick.py"],
}
os.execv(sys.executable, [sys.executable, *args[job]])
