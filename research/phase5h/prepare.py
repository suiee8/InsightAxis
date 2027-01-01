from register import *
import sys, hashlib, json
import numpy as np

ROOT = Path(__file__).resolve().parent
G = ROOT.parent / "phase5g"
sys.path.insert(0, str(G))
import score as g, inputs

inputs.L = G / "local"
g.FAMILY = 843
g.b.R = 20000
cache = ROOT / "local"
cache.mkdir(exist_ok=True)


def classify(r):
    v = r.pow(2).rolling(24).sum().pow(0.5)
    base = v.shift(1).rolling(720, min_periods=648).median()
    den = r.abs().rolling(24).sum()
    trend = r.rolling(24).sum().abs() >= 0.30 * den
    codes = (v > base).astype(int) * 2 + (trend & (den > 0)).astype(int)
    return codes.where(v.notna() & base.notna())


def build():
    hashes = {}
    for path in [
        G / "score.py",
        G / "inputs.py",
        G / "registry.csv",
        G / "scores.csv",
        ROOT.parent / "phase5/replay_source.py",
        *[(G / "local" / f"{s}.parquet") for s in markets],
        *[
            ROOT.parent / f"phase5f/local/{s}-{h}.parquet"
            for s in markets
            for h in g.b.H
        ],
    ]:
        hashes[str(path.relative_to(ROOT.parent))] = hashlib.sha256(
            path.read_bytes()
        ).hexdigest()
    for file in ["receipts.csv", "metals.csv"]:
        for row in pd.read_csv(G / file).itertuples():
            if "um/" in row.key and "klines" in row.key:
                p = inputs.L / ("um-" + row.key.split("/")[-1])
                assert hashlib.sha256(p.read_bytes()).hexdigest() == row.sha256
    for s in markets:
        r = inputs.klines(s, "um").r.reindex(
            range(inputs.minute("2020-01-01"), inputs.STOP, 60)
        )
        z = pd.DataFrame({"r": r, "state": classify(r)})
        for h in g.b.H:
            z[str(h)] = r.rolling(h // 60).mean().shift(1 - h // 60)
        z.to_parquet(cache / f"{s}.parquet")
        print(s, z.r.count(), flush=True)
    Path("dependencies.json").write_text(json.dumps(hashes, indent=2))


if __name__ == "__main__":
    build()
