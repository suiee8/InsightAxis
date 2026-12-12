"""Phase 23 paper policies. Research outputs cannot update a live pointer."""
from __future__ import annotations

import functools
import hashlib
import json
import sqlite3
from pathlib import Path

import numpy as np

from ..market_scope import PERPETUALS
from ..store import Bars
from ..timeframes import Timeframe
from .dossiers import COST_MODEL
from .replay import cost_r
from .resolve import HORIZON_BARS, resolve_plan

REPORT = "63d765011e8a4b523752c9b8d8188edd8e830c2786b4192409e057bd1506132f"
EARLIEST = 1793491200000
INTERVALS = ("5m", "15m", "1h", "4h", "1d")
CONTRACTS = frozenset(m["symbol"] for m in PERPETUALS)
MODEL_NAMES = ("GARCH", "GJR", "HAR", "MFE", "MAE", "logistic", "boost", "HMM2", "HMM3",
               "Kalman", "OU", "PCA", "OLS", "ridge", "ARIMA", "VAR")


def trial_count(root: Path) -> int:
    path = root / "phase23" / "trials.sqlite"
    if not path.is_file():
        return 0
    db = sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True)
    try:
        return int(db.execute("SELECT count(*) FROM learning_trials_v1").fetchone()[0])
    finally:
        db.close()


@functools.lru_cache(maxsize=2)
def _load(path: Path, mtime: int):
    report = json.loads(path.read_bytes())
    if hashlib.sha256(json.dumps(report,sort_keys=True,allow_nan=False).encode()).hexdigest()!=REPORT:
        raise ValueError("unverified model output")
    return report


def status(root: Path, symbol: str, tf: str) -> dict:
    if symbol not in CONTRACTS or tf not in INTERVALS:
        raise ValueError("unsupported scope")
    path = root / "phase23" / f"report-{REPORT}.json"
    try:
        report = _load(path, path.stat().st_mtime_ns)
    except (OSError, ValueError):
        report = None
    models = []
    for name in MODEL_NAMES:
        matches = []
        if report:
            for key, spec in report["specs"].items():
                same = spec["symbol"] == symbol or (name=="OU" and
                      (spec["symbol"],symbol) in {("BTC/USDT:USDT","ETH/USDT:USDT"),("XAU/USDT:USDT","XAG/USDT:USDT")})
                if spec["model"] != name or not (same or name=="PCA"):
                    continue
                if name in ("MFE","MAE","logistic","boost","Kalman","OLS","ridge","ARIMA","VAR") and spec["timeframe"] != tf:
                    continue
                matches.append((key,report["results"][key]))
        # Preserve all trial IDs for audit, but distinguish a corrected fit
        # from its previous numerical failure when displaying current blockers.
        superseded = {report["specs"][k].get("corrects") for k, _ in matches} if report else set()
        reasons = {r["reason"] for k, r in matches if k not in superseded}
        # This release has no eligible artifacts. Never promote an offline point estimate.
        models.append({"model":name,"status":"disabled" if matches else "unavailable",
                       "reason":", ".join(sorted(reasons)) or "verified report unavailable",
                       "trials":[k for k,_ in matches], "value":None, "uncertainty":None, "valid":False})
    return {"report":REPORT if report else None,"cost":COST_MODEL,"models":models}


def calibration_cell(rows: list[dict], probability: float, rr: float, cutoff: int):
    """Independent filled opportunities in the return-calibration fold only."""
    from .learning_calibration import _band_returns
    from .quant_scoring import bucket

    if not (0 <= probability <= 1 and np.isfinite(rr) and rr >= 1):
        return None
    cell = bucket(probability, rr)
    previous_end = -1
    selected = []
    for row in rows:
        if not previous_end <= row["start"] < row["end"] < cutoff:
            return None
        previous_end = row["end"]
        if not row["acted"]:
            continue
        if (row["ambiguous"] or row["net_r"] is None or not np.isfinite(row["net_r"])
                or not 0 <= row["p"] <= 1 or not np.isfinite(row["rr1"])):
            return None
        if bucket(row["p"], row["rr1"]) == cell:
            selected.append({"net_r": row["net_r"], "y": row["exit"] == "tp"})
    band = _band_returns(selected, np.full(len(selected), probability))[min(int(probability*5), 4)]
    if "credible_95" not in band:
        return None
    return {"n":band["n"], "probability":probability, "interval":band["target_probability_band_95"],
            "expected":band["expected_net_r"], "bound":band["credible_95"]}


def settle(plan: dict | None, bars: Bars, start: int, timeframe: Timeframe, funding):
    """Shared paper/replay resolution. A late limit has only the original remaining horizon."""
    if len(bars)!=HORIZON_BARS or not np.array_equal(bars.ts,start+np.arange(HORIZON_BARS)*timeframe.ms):
        return None
    cash = {"acted":False,"net_r":0.,"stress_r":0.,"funding_r":0.}
    if not plan:
        return cash
    side = 1 if plan["side"]=="long" else -1
    limit = plan["kind"]=="limit"
    k = next((j for j in range(3) if not limit or
              (bars.l[j]<=plan["entry"] if side>0 else bars.h[j]>=plan["entry"])),None)
    if k is None:
        return cash | {"reason":"unfilled"}
    entry = float(bars.o[k])
    intrabar = limit and (entry-plan["entry"])*side>0
    if intrabar:
        entry=plan["entry"]
    stop,tp=plan["stop"],plan["target1"]
    risk,room=(entry-stop)*side,(tp-entry)*side
    if risk<=0 or room<=0:
        return cash | {"reason":"invalid_fill"}
    fee,slip=COST_MODEL["fee_bps_per_side"],COST_MODEL["slippage_bps_per_side"]
    if plan.get("constrained") and (room<risk or cost_r(entry,tp,stop,fee,slip)*risk/room>.25
            or risk<max(.5*plan["atr"],entry*plan["sigma"]) or risk>5*plan["atr"]):
        return cash | {"reason":"fill_constraints"}
    fill=int(bars.ts[k])
    r=resolve_plan(side=plan["side"],entry=entry,stop=stop,target1=tp,invalidation=plan.get("invalidation"),
                   created_at=fill,tf_ms=timeframe.ms,ts=bars.ts,o=bars.o,h=bars.h,low=bars.l,c=bars.c,
                   horizon_bars=HORIZON_BARS-k)
    if r.exit_ts is None or r.r is None or r.exit_price is None:
        return None
    fees=cost_r(entry,r.exit_price,stop,fee,slip)
    exit_at=r.exit_ts+timeframe.ms
    unknown=funding is None or any((intrabar and fill<t<fill+timeframe.ms) or
            (r.outcome in ("tp","sl") and r.exit_ts<t<exit_at) for t,_,_ in (funding or []))
    carry=None if unknown else sum(-side*mark*rate/risk for t,rate,mark in funding if fill<t<exit_at)
    return {"acted":True,"exit":r.outcome,"entry":entry,"exit_price":r.exit_price,"exit_at":exit_at,
            "ambiguous":r.ambiguous or (intrabar and r.exit_ts==fill and r.outcome in ("tp","sl")),
            "gross_r":r.r,"cost_r":fees,"funding_r":carry,
            "net_r":None if unknown else r.r-fees+carry,"stress_r":None if unknown else r.r-2*fees+carry}
