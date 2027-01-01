from pathlib import Path
import json, hashlib, zipfile, io
import pandas as pd
from engine import HOLDS, POOL

notebook = json.loads(Path("InsightAxis-StageB.ipynb").read_text())
src = "".join(notebook["cells"][1]["source"])
assert src == Path("engine.py").read_text() + "\n" + Path(
    "checks.py"
).read_text().replace("from engine import *", "")
with zipfile.ZipFile(Path.home() / "Downloads/InsightAxis-StageB-results.zip") as z:
    assert z.testzip() is None
    r = json.loads(z.read("runtime.json"))
    assert r["source"] == hashlib.sha256(src.encode()).hexdigest()
    assert (
        r["inputs"] == hashlib.sha256(Path("local/bars.csv").read_bytes()).hexdigest()
    )
    a, e, d = [
        pd.read_csv(io.BytesIO(z.read(k + ".csv")))
        for k in ["coverage", "confirmed", "states"]
    ]
    assert len(a) == 8 and len(e) == a.confirmations.sum() and len(d) == a.bars.sum()
    assert (
        d.end.max() == 29977920 and not d.duplicated(["market", "minutes", "end"]).any()
    )
    for row in a.itertuples():
        q = e[(e.market == row.market) & (e.minutes == row.minutes)]
        s = d[(d.market == row.market) & (d.minutes == row.minutes)]
        assert (
            row.decision_pool == (row.market in POOL)
            and row.max_hold == HOLDS[row.minutes]
        )
        assert row.bars == len(s) and s.atr.notna().sum() == row.ready
        assert (
            row.confirmations == len(q)
            and q.confirmed.tolist() == s.end[s.confirmed_now].tolist()
        )
        assert (q.extreme_end <= q.confirmed).all() and s[
            s.confirmed_now
        ].provisional_price.isna().all()
        assert q.groupby("segment").side.diff().dropna().abs().eq(2).all()
    for k in ["runtime.json", "coverage.csv", "confirmed.csv", "states.csv"]:
        Path(k).write_bytes(z.read(k))
    print(a.to_string(index=False))
    print(len(d), len(e))
