"""Offline archive verification and monthly reduction. No model fitting or scoring."""
import os
os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", POLARS_MAX_THREADS="2")
from datetime import datetime, timezone
from pathlib import Path
from hashlib import sha256
import csv, io, json, sys, zipfile
import numpy as np
import polars as pl
import pyarrow as pa
import pyarrow.parquet as pq

BASE = Path(__file__).resolve().parent
WORK = BASE.parents[1]/"artifacts/direction-20261231/work"
H, S = WORK/"Hourly", WORK/"Staggered"
OUT = BASE/"inputs"
SOURCE = Path.home()/"Documents/Codex/2026-12-30/commit-if-there-any-pending-changes/outputs/PriceAction/source"


def verified(p, digest):
    raw = p.read_bytes()
    if sha256(raw).hexdigest() != digest:
        raise ValueError(f"Checksum mismatch: {p.name}")
    return raw


lock = json.loads(verified(S/"training-lock.json", "daec7ba23e66960bf4934ecc11608ef2b96d368908fc57557bc4a067c2b4fd9f"))
for name in ["candles.py","signals.py","factors.py","model.py","fit.py"]:
    verified(S/name,lock[name])
sys.path.insert(0,str(S))
from candles import place, SYMBOLS, MINUTE, FEEDS
from factors import augmented, UPPER
from boundary import available, features, outcomes


def ms(date):
    return int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp())*1000


def month_grid(records, sym, start, end):
    grid = np.full(((end-start)//MINUTE,12),np.nan)
    total = 0
    for r in records:
        feed, period = r["feed"], r["period"]
        if r["symbol"] != sym or feed not in FEEDS:
            continue
        first = ms(period+"-01" if len(period)==7 else period)
        last = end if len(period)==7 else first+86400000
        assert start<=first<last<=end<=ms("2026-12-30")
        name = f"{sym}-1m-{period}.zip"
        folder = H/"cache"/feed
        if feed=="klines":
            folder = WORK/"PriceAction/source" if (WORK/"PriceAction/source"/name).exists() else SOURCE
        raw = verified(folder/name,r["sha256"])
        with zipfile.ZipFile(io.BytesIO(raw)) as arc:
            table = pl.read_csv(arc.read(name[:-4]+".csv"),infer_schema=False).cast(pl.Float64)
        assert len(table)==r["rows"] and len(raw)==r["bytes"]
        place(grid,table.to_numpy(),feed,first,last,start)
        total += len(table)
    return grid,total


def reduce_month(grids, j, start, end, previous, truth):
    # Retain 14 hours from last month for labels spanning the boundary.
    origin = start-len(previous[j])
    own = np.concatenate([previous[j],grids[j]])
    peer = np.concatenate([previous[j^1],grids[j^1]])
    # Each training bucket is defined by *close*, exclusively after start.
    t = np.arange(max(start-55,origin+780),end-59,5)
    k = t-origin
    ok = available(own,k)
    t,k = t[ok],k[ok]
    assert (t+60>start).all() and (t+60<=end).all()
    enc = np.empty((len(t),69),np.int8)
    sig = np.empty(len(t))
    for i in range(0,len(k),128):
        block = slice(i,i+128)
        enc[block],sig[block] = features(own,peer,k[block])
    ret,gap,inside = outcomes(own,k)
    old = ~(gap|inside)
    valid = np.isfinite(ret)
    sign = np.sign(ret)
    move = np.tanh(ret/(sig*np.sqrt(60))).astype("float32")
    hours = t%60==0
    stats = []
    for rule,sel in [("archive",old),("call",valid)]:
        for sampling,u in [("rolling",sel),("hourly",sel&hours)]:
            assert valid[u].all()
            a = augmented(enc[u],t[u],sign[u],move[u])
            products = (a.T@a)[UPPER]
            if rule=="archive" and sampling=="rolling" and truth is not None:
                np.testing.assert_allclose(products,truth,rtol=1e-10,atol=1e-8)
            stats.append(dict(rule=rule,model=sampling,market=j,n=len(a),
                last=int(t[u].max()+60) if u.any() else -1,products=products.tolist()))
    rows = []
    for i in np.flatnonzero(hours):
        cut = k[i]-60
        rows.append(dict(minute=int(t[i]),market=j,x=enc[i].tobytes(),
            sign=int(sign[i]) if valid[i] else None,gap=bool(gap[i]),inside=bool(inside[i]),
            previous=int(own[cut-1,3]>own[cut-60,0]),momentum=int(own[cut-1,3]>own[cut-240,0])))
    return stats,rows


def main():
    if not __debug__:
        raise RuntimeError("Enable assertions")
    OUT.mkdir(exist_ok=True)
    receipts = json.loads(verified(H/"archive_receipts.json",
        "475bda7fd366d32f27344362f29a04b8a29d32211838139c63f169f1b374d795"))["archives"]
    verified(S/"staggered.npz",lock["staggered.npz"])
    with np.load(S/"staggered.npz",allow_pickle=False) as z:
        original = z["rolling"][0]
    pred = S/"colab/predictions.csv"
    verified(pred,"1ecf2eb9c050c9b38cdf274a66084e775b7f7f3759ef9b8a775bce8158c9dfbd")
    with pred.open(newline="") as f:
        export = list(csv.DictReader(f))
    assert len(export)==18871
    previous = [np.empty((0,12)) for _ in SYMBOLS]
    audit = []
    for month in range(1,13):
        label = f"2026-{month:02}"
        start = ms(label+"-01")
        end = ms(f"2026-{month+1:02}-01" if month<12 else "2026-12-30")
        records = [r for r in receipts if r["period"].startswith(label) and r["period"]<"2026-12-30"]
        grids,counts = zip(*(month_grid(records,s,start,end) for s in SYMBOLS))
        rows,stats = [],[]
        for j,s in enumerate(SYMBOLS):
            ref = original[month-1,j] if month<12 else None
            a,b = reduce_month(grids,j,start//MINUTE,end//MINUTE,previous,ref)
            stats.extend(a)
            rows.extend(b)
        previous = [g[-840:].copy() for g in grids]
        del grids
        comparisons = []
        for r in export:
            if r["target_utc"].startswith(label):
                comparisons.append(dict(minute=int(datetime.fromisoformat(r["target_utc"]).timestamp())//60,
                    market=SYMBOLS.index(r["symbol"]),actual_up=int(r["actual_up"]),flat=int(r["flat"]),
                    **{k:float(v) if v else None for k,v in r.items() if k in
                    ("rolling_60","hourly_60","blend_60","old_rate","old_control_60","old_depth_60",
                     "old_previous_chart","old_direction_60","old_sync_60")}))
        for key,contents in [("hour",rows),("stats",stats),("export",comparisons)]:
            if contents:
                pq.write_table(pa.Table.from_pylist(contents),OUT/f"{label}-{key}.parquet",compression="zstd")
        audit.append(dict(month=month,archives=len(records),candles=sum(counts),hourly=len(rows),
            rolling=sum(r["n"] for r in stats if r["rule"]=="call" and r["model"]=="rolling"),
            missing=sum(r["sign"] is None for r in rows),products_checked=month<12))
        print(audit[-1],flush=True)
    (BASE/"preparation.json").write_text(json.dumps(audit,indent=2)+"\n")


if __name__=="__main__":
    main()
