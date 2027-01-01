import csv, zipfile, io, collections
from pathlib import Path
import pandas as pd

keep = []
for p in Path("local").glob("*metrics*.zip"):
    with zipfile.ZipFile(p) as z:
        rows = csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode("utf-8-sig")))
        bytime = collections.defaultdict(set)
        for r in rows:
            if r["symbol"] == p.name.split("-")[0] and r["create_time"].startswith(
                p.stem[-10:]
            ):
                bytime[r["create_time"]].add(float(r["sum_open_interest"]))
        if any(len(v) > 1 for v in bytime.values()):
            keep.append(p.name)
pd.Series(keep, dtype=str, name="file").to_csv("conflicts.csv", index=False)
print("conflicts", len(keep))
