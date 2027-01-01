"""Monthly replay, including refits on synchronized placebo labels."""

from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from threadpoolctl import threadpool_limits
from prepare import base as b, HERE, CACHE, FIELDS, LEADS, read5, manifest
import numpy as np
import pandas as pd
import json, zipfile, io, sys


def run(job):
    lead, start, count = job
    b.SEED = 541906
    b.R = count + 1
    b.tested = set()
    b.folds = []
    b.dnull = defaultdict(lambda: np.zeros((b.R, len(b.MODELS) + 1)))
    models = defaultdict(b.fresh)
    parts = []
    hashes = json.loads((HERE / "features.json").read_bytes())
    assert len(hashes) == 192
    with (
        threadpool_limits(limits=1),
        zipfile.ZipFile(
            b.ROOT / "drive-download-20261231T213026Z-1-001.zip"
        ) as archive,
    ):
        for name, sha in sorted(hashes.items()):
            data = (CACHE / name).read_bytes()
            assert b.digest(data) == sha
            frame = pd.read_parquet(io.BytesIO(data), filters=[("lead", "=", lead)])
            s = name[:7]
            mo = name[8:15]
            a = b.start(mo + "-01")
            end = min(
                b.STOP,
                int(
                    (
                        pd.Timestamp(mo + "-01", tz="UTC") + pd.offsets.MonthBegin()
                    ).timestamp()
                    / 60
                ),
            )
            ref = "predictions/" + name
            expected = read5(archive, ref) if lead == 60 and ref in manifest else None
            for h, d in frame.groupby("h"):
                t = d.t.to_numpy()
                assert (
                    t.min() >= a + 60 + h
                    and t.max() + h <= end
                    and (np.diff(t) >= h).all()
                )
                q = models[s, h]
                orders, _ = b.orders(t, a)
                ids = np.random.default_rng([b.SEED, a]).integers(
                    120, size=start + count
                )[start:]
                ix = orders[np.r_[0, ids]]
                p = dict(
                    s=s,
                    mo=mo,
                    h=h,
                    t=t,
                    a=a,
                    b=end,
                    d=d.drop(columns=FIELDS).reset_index(drop=True),
                    x=d[FIELDS].to_numpy(np.float32),
                    code=d.code.to_numpy(int),
                    y=d.y.to_numpy(np.int8)[ix],
                    ix=ix,
                )
                if len(q["prior"]) == 3:
                    pred = b.direction(q, p)
                    if lead == 60:
                        old = expected[expected.h == h].reset_index(drop=True)
                        for k in ["t", "scale", "threshold"] + b.MODELS:
                            np.testing.assert_array_equal(
                                pred[k], old[k], err_msg=name + " " + k
                            )
                    parts.append(pred)
                b.advance(q, p)
            if mo.endswith("-12"):
                print(lead, s, mo, len(parts), flush=True)
    preds = pd.concat(parts, ignore_index=True)
    folds = pd.DataFrame(b.folds).assign(lead=lead)
    for k in ["cal_call", "selection_call", "first_test_call"]:
        folds[k] += 60 - lead
    assert len(folds) == 538 and len(preds) == 166650 and len(b.tested) == 12
    if start == 0:
        preds.to_parquet(CACHE / f"pred-{lead}.pq", index=False)
        folds.to_csv(HERE / f"folds-{lead}.csv", index=False)
    results = []
    for (s, h), values in b.dnull.items():
        results.append(
            pd.DataFrame(
                dict(
                    market=s,
                    h=h,
                    lead=lead,
                    run=np.r_[0, np.arange(start + 1, start + count + 1)],
                    net=values[:, 0],
                    known=values[:, -1],
                )
            )
        )
    pd.concat(results).to_csv(HERE / f"null-{start}-{lead}.csv", index=False)
    print("Done", lead, flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run with assertions")
    reg = pd.read_csv(HERE / "registration.csv")
    assert reg.plan_sha256.eq(b.digest((HERE / "PLAN.txt").read_bytes())).all()
    start, count = map(int, sys.argv[1:]) if len(sys.argv) > 1 else (0, 199)
    assert 0 <= start < start + count <= 5999
    with ProcessPoolExecutor(max_workers=4) as pool:
        list(pool.map(run, [(l, start, count) for l in LEADS]))
