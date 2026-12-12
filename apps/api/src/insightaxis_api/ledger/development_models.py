"""Serve only the pinned M-A1 historical summaries, without any activation path."""

from functools import lru_cache
import hashlib
import json

REPORT = "8552e1dab68b6d0cdd4cbf3b4f202d3c4a2b91186b01afea30d1471a321b6bff"


@lru_cache(maxsize=1)
def load(path, mtime):
    report = json.loads(path.read_bytes())
    if hashlib.sha256(json.dumps(report, sort_keys=True, allow_nan=False).encode()).hexdigest() != REPORT:
        raise ValueError("report integrity")
    return report


def status(root, symbol, tf):
    path = root / "phase24" / f"report-{REPORT}.json"
    try:
        report = load(path, path.stat().st_mtime_ns)
    except (ValueError, OSError):
        return {
            "report": None,
            "barriers": [],
            "models": [
                dict(
                    model="M-A1",
                    status="unavailable",
                    valid=False,
                    reason="Verified development report unavailable",
                    trials=[],
                )
            ],
        }
    groups = {}
    barriers = []
    for key, s in report["specs"].items():
        name = s["model"]
        if s["symbol"] != symbol and not (
            name == "PCA" or (name == "OU" and s["symbol"].startswith("X") == symbol.startswith("X"))
        ):
            continue
        if name in ("MFE", "MAE", "Kalman", "barrier", "logistic", "boost") and tf != s["timeframe"]:
            continue
        r = report["results"][key]
        groups.setdefault(name, []).append((key, r["reason"]))
        if name == "barrier" and r.get("n"):
            barriers.append(dict(r, side=s["side"], multiple=s["multiple"]))
    models = [
        dict(
            model=name,
            status="disabled",
            valid=False,
            trials=[key for key, _ in items],
            reason=" · ".join(sorted({reason for _, reason in items})),
        )
        for name, items in sorted(groups.items())
    ]
    return dict(report=REPORT, models=models, barriers=barriers)
