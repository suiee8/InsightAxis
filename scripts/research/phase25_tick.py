"""Lightweight scheduler entry point. Skip expensive imports when nothing is due."""

import hashlib
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path("data/quant-research/phase25")
FAMILY = "0a80979ca2f2842bc233080a3fc7aab656cd7480a06c3102396d453c73a406e3"
RUNTIME = "082639c3eeca4969c14213d631dd63e5548c0879206701eaf0cd99b4bc0357d5"
AMENDMENT = {
    "silver_v2.py": "6fe781aa6536c77212b253b71796790d9828e54d7cc571c47971ad763133bdd4",
    "phase28_data.py": "c077a156b1679193a51d78922035007acb99c030aac68a59e048a74955c2f999",
    "silver_v1.py": "5ad0ee296732b2de35018946c02f14177ef8a092e9791d1b666278b26e793553",
    "silver_crosscheck.py": "d737a777c83782eea8e548daa3741c4435856c05692835aef22e313614fd7d34",
    "oi_v1.py": "fe91a6c34b69c79a084eb771cfb9c149414ecdad50ae72f773434c6f71001055",
    "blocker_audit.py": "1a66623a4a1107dadb27ab7523372529d987a5ca38d265e6d5536ae1e5d54dfd",
    "forward_health.py": "864961b3cca6ef3af1212e3094f13dfbcc34a86277b359a96c8d90bca49ab245",
    "amended_collector.py": "b8ff51bf09aa6f327dab3b79b8da677fba494da17eb94f2ec8a81ae4fe6a4876",
}


def tick():
    for name, expected in (AMENDMENT | {"phase25_runtime.py": RUNTIME}).items():
        if (
            hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
            != expected
        ):
            raise ValueError("Amendment drift: " + name)
    raw = Path("docs/phase25.json").read_bytes()
    if (
        hashlib.sha256(raw).hexdigest()
        != "962f8f0027ed3449a8cc75beec6e37f288bd8cb2edf62f36c19348fd41256079"
    ):
        raise ValueError("Unexpected trial report")
    report = json.loads(raw)
    encoded = json.dumps(report["family"], sort_keys=True, allow_nan=False).encode()
    if hashlib.sha256(encoded).hexdigest() != FAMILY:
        raise ValueError("Unexpected registration")
    day = datetime.now(UTC).date()
    state = ROOT / "last-collection.json"
    previous = json.loads(state.read_bytes()) if state.exists() else {}
    first = min(t["spec"]["forward"][0] for t in report["trials"])
    if (
        previous.get("day") == str(day)
        and previous.get("amendment") == AMENDMENT
        and previous.get("runtime") == RUNTIME
        and time.time() * 1000 < first
    ):
        # A completed daily import must not conceal a new dependency or bundle
        # mismatch until midnight. This path needs no numerical or API imports.
        from phase25_runtime import registered_code

        parent = json.loads(Path("docs/interval-recovery.json").read_bytes())["family"]
        current = {}
        for name in report["family"]["code"]:
            path = (
                ROOT / name if name == "engine.mjs" else Path(__file__).with_name(name)
            )
            current[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        registered_code(parent, current)
        return
    for name in (
        "POLARS_MAX_THREADS",
        "OPENBLAS_NUM_THREADS",
        "MKL_NUM_THREADS",
        "OMP_NUM_THREADS",
    ):
        os.environ[name] = "1"
    from amended_collector import collect
    from phase25_display import refresh

    # A pass stages at most one symbol after publishing its coverage.
    # Mark the day complete only on a subsequent pass that saw every receipt.
    complete = collect(report)
    refresh(report)
    if complete:
        tmp = state.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(
                {
                    "day": str(day),
                    "completed": datetime.now(UTC).isoformat(),
                    "amendment": AMENDMENT,
                    "runtime": RUNTIME,
                }
            )
        )
        tmp.replace(state)


def scheduled():
    from insightaxis_api.ledger.automation import now, paused, put, read

    root = ROOT.parent / "phase28"
    if paused(root):
        return
    path = root / "recorder-health.json"
    prior = read(path, {})
    stamp = now()
    try:
        tick()
    except Exception as exc:
        put(
            path,
            {
                "attempt": stamp,
                "error": type(exc).__name__,
                "detail": str(exc)[:160] if type(exc) is ValueError else None,
                "ok": prior.get("ok"),
                "failures": prior.get("failures", 0) + 1,
            },
        )
        raise
    since = (
        prior.get("since", stamp) if stamp - (prior.get("ok") or 0) < 180000 else stamp
    )
    put(
        path,
        {"attempt": stamp, "since": since, "ok": now(), "failures": 0, "error": None},
    )


if __name__ == "__main__":
    scheduled()
