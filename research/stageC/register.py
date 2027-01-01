from pathlib import Path
import sys, pandas as pd, hashlib

sys.path.insert(0, "../stageA")
from stage import reserve

p = pd.read_csv("../phase5h/registry.csv")
assert len(p) == 843
r = pd.DataFrame(
    [
        dict(
            phase="StageC",
            market="BTC+ETH",
            h=h,
            lead=60,
            rule=k,
            scenario=str(w) + "m",
            plan_sha256=hashlib.sha256(Path("PLAN.md").read_bytes()).hexdigest(),
        )
        for k in ["wave3", "wave5", "sweep", "retest", "pullback", "unwind"]
        for w, h in [(240, 1440), (1440, 7200)]
    ]
)
reserve(p, r, Path("registered.csv"))
