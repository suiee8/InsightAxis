"""Phase 23 technical correction. Preserve failed attempts and rescore only the two mismatched buffers."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

from model_trials import INPUT, ROOT, digest, file_digest, finalize, peak_mib

PARENT = "0c37c99b2bda04a2a69ea08d216756a81c1ba193d27e2c6953fe7a215ac80fac"


def correction():
    from insightaxis_api.ledger.store import LedgerStore
    store = LedgerStore(ROOT/"trials.sqlite")
    try:
        original = json.loads((ROOT/f"family-{PARENT}.json").read_text())
        if digest(original) != PARENT or original["input"] != INPUT:
            raise ValueError("unverified parent")
        rows = store.learning_trials(5000)["trials"]
        specs = {r["id"]: r["manifest"] for r in rows if r["manifest"].get("family")==PARENT}
        if len(specs) != len(original["scope"]):
            raise ValueError("incomplete family")
        affected = [k for k,s in specs.items() if s["era"]=="early" and s["model"]=="VAR"
                    and s["timeframe"]=="5m" and s["symbol"].startswith(("BTC/","ETH/"))]
        scope = {"parent":PARENT,"fix":"align both trailing 600-day arrays", "attempts":sorted(affected),
                 "code":file_digest(__file__), "data":{s:file_digest(ROOT/f"{s}-5m-{INPUT}.bin")
                                                     for s in ["BTCUSDT","ETHUSDT"]}}
        family = digest(scope)
        (ROOT/f"family-{family}.json").write_text(json.dumps(scope))
        jobs = {}
        for old in sorted(affected):
            new = {**specs[old],"family":family,"corrects":old}
            key = digest(new)
            store.register_learning_trial(key,new)
            jobs[key] = new
        subprocess.run([sys.executable,__file__,"--aligned"],input=json.dumps(jobs).encode(),check=True)
        finalize(store,family,specs|jobs)
    finally:
        store.close()


def aligned():
    import sqlite3
    from model_walk import diagnostics
    db = sqlite3.connect((ROOT/"trials.sqlite").resolve().as_uri()+"?mode=ro",uri=True)
    for key,spec in json.load(sys.stdin).items():
        if digest(spec)!=key or not db.execute("SELECT 1 FROM learning_trials_v1 WHERE id=?",(key,)).fetchone():
            raise ValueError("unregistered job")
        target=ROOT/f"score-{key}.json"
        if target.exists():
            continue
        family=json.loads((ROOT/f"family-{spec['family']}.json").read_text())
        if digest(family)!=spec["family"] or family["parent"]!=PARENT:
            raise ValueError("unknown scope")
        series=[]
        for symbol in ("BTCUSDT","ETHUSDT"):
            f = ROOT/f"{symbol}-5m-{INPUT}.bin"
            if file_digest(f)!=family["data"][symbol]:
                raise ValueError("changed buffer")
            series.append(np.memmap(f,mode="r",dtype="<f8").reshape(-1,7)[-600*288:])
        if spec["symbol"].startswith("ETH"):
            series.reverse()
        first,second=series
        ts=first[:,0].astype(np.int64)
        if not (np.array_equal(ts,second[:,0]) and np.all(np.diff(ts)==300000)
                and ts[-1]+300000==spec["validation_end"]):
            raise ValueError("unaligned buffers")
        result=diagnostics("VAR", ts, np.log(first[:,4]),np.log(second[:,4]),spec["validation_end"])
        result["worker_peak_mib"]=peak_mib()
        if result["worker_peak_mib"] > 256:
            result["reason"]="worker memory limit"
        target.write_text(json.dumps(result,allow_nan=False))


if __name__=="__main__":
    aligned() if "--aligned" in sys.argv else correction()
