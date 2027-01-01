"""One-hour audit. Only monthly historical reductions and recorded comparisons are accepted."""
from datetime import datetime, timezone
import csv, os, platform
from pathlib import Path
import numpy as np
import pyarrow.parquet as pq
if not Path(__file__).with_name("candles.py").exists():
    import prepare  # Validate the archive source lock before importing research modules.
from candles import SYMBOLS
from factors import unpack, design
from model import flat_bins, prior
from fit import solve

BASE = Path(__file__).resolve().parent
INPUT = BASE/"inputs"
RULES = ("archive", "call")
MODELS = ("rolling","hourly")
TRIALS = [
    ("archive","Rebuild published accuracy and non-up share", "historic activity [T-780,T+60), reconciliation only"),
    ("rescore","Does future screening change the evaluation population?", "archived fit, eligible [T-780,T-60)"),
    ("corrected","Does correcting training and evaluation change accuracy?", "call-time fit and eligibility [T-780,T-60)"),
]


def minute(month):
    return int(datetime(2026,month,1,tzinfo=timezone.utc).timestamp())//60


END = int(datetime(2026,12,30,tzinfo=timezone.utc).timestamp())//60


def read(month,key):
    if not 1<=month<=12 or key not in ("stats","hour","export"):
        raise ValueError("Unexpected partition")
    return pq.read_table(INPUT/f"2026-{month:02}-{key}.parquet",use_threads=False).to_pylist()


def matrix(rows):
    return np.frombuffer(b"".join(r["x"] for r in rows),np.int8).reshape(len(rows),69)


def add_training(state, stats, rows, start, end):
    if end>minute(12) or start>=end or start!=state["until"]:
        raise ValueError("Out-of-order or post-fit month")
    if len(stats)!=16 or len({(r["rule"],r["model"],r["market"]) for r in stats})!=16:
        raise ValueError("Missing or duplicated training cell")
    for r in stats:
        if r["n"] and not start<r["last"]<=end:
            raise ValueError("Training label overlap")
        block = unpack(np.asarray(r["products"]))
        if r["n"]!=block[0,0] or not np.isfinite(block).all():
            raise ValueError("Corrupt training products")
        state[r["rule"]][r["model"]][r["market"]] += block
    for r,b in zip(rows,flat_bins(matrix(rows)),strict=True):
        if not start<=r["minute"]<=end-60:
            raise ValueError("Training rate includes an overlapping label")
        if r["sign"] is None:
            continue
        for rule in RULES:
            if rule=="archive" and (r["gap"] or r["inside"]):
                continue
            state[rule]["counts"][r["market"],b,r["sign"]+1] += 1
    for rule in RULES:
        v = state[rule]
        np.testing.assert_array_equal(v["counts"].sum((1,2)),v["hourly"][:,0,0])
    state["until"] = end


def initial():
    d = {rule:dict(rolling=np.zeros((4,52,52)),hourly=np.zeros((4,52,52)),
                   counts=np.zeros((4,4,3))) for rule in RULES}
    d["until"] = minute(1)
    return d


def forecast(history, x, t, m, cutoff):
    if t.min()-780<cutoff or t.max()+60>END:
        raise ValueError("Evaluation outside historical fold")
    counts = history["counts"]
    n = counts.sum((1,2))
    flat = (counts[:,:,1].sum(1)+1)/(n+100)
    rates = np.column_stack([(counts[:,:,2]-counts[:,:,0]).sum(1)/(n+1850),
                             (counts[:,:,1]+100*flat[:,None])/(counts.sum(2)+100)])
    base = prior(x,m,rates)-.5
    z = np.column_stack([np.ones(len(x)),design(x,t)])
    output = {"past_majority":(counts[:,:,2].sum(1)[m]*2>=n[m]).astype(float)}
    for model in MODELS:
        # Exact archived ridge equations required for the paired counterfactual.
        p = history[model]/(12. if model=="rolling" else 1.)
        q = z@solve(p.sum(0),18000.)
        for group in (0,1):
            sub = m//2==group
            q[sub] = .62*q[sub]+.38*(z[sub]@solve(p[group*2:group*2+2].sum(0),22000.))
        output[model] = np.clip(.5+(base+.6*q[:,0]+.4*q[:,1]),.15,.85)
    return output


def replay():
    state = initial()
    rows,log = [],[]
    for month in range(1,13):
        start = minute(month)
        stop = minute(month+1) if month<12 else END
        data = read(month,"hour")
        assert state["until"]==start
        if month>=6:
            test = [r for r in data if start+780<=r["minute"]<stop]
            t = np.array([r["minute"] for r in test])
            m = np.array([r["market"] for r in test])
            x = matrix(test)
            assert len(set(zip(t,m)))==len(t) and (t%60==0).all()
            pred = {k:forecast(state[k],x,t,m,start) for k in RULES}
            ref = {(r["minute"],r["market"]):r for r in read(month,"export")}
            errors = []
            for i,r in enumerate(test):
                old = not (r["gap"] or r["inside"])
                check = ref.pop((t[i],m[i]),None)
                assert old==(check is not None)
                if old:
                    assert check["actual_up"]==int(r["sign"]>0) and check["flat"]==int(r["sign"]==0)
                    for model in MODELS:
                        v,w = pred["archive"][model][i],check[model+"_60"]
                        errors.append(abs(v-w))
                        assert (v>=.5)==(w>=.5)
                row = dict(month=month,symbol=SYMBOLS[m[i]],minute=int(t[i]),old=old,
                    gap=r["gap"],inside=r["inside"],sign=r["sign"],previous=r["previous"],
                    momentum=r["momentum"])
                for k in RULES:
                    for model,v in pred[k].items():
                        row[k+"_"+model] = float(v[i])
                if old:
                    row.update({k:v for k,v in check.items() if k.startswith("old_") or k=="blend_60"})
                rows.append(row)
            assert not ref and max(errors)<1e-10
            log.append(dict(month=month,cutoff=start,first_input=int(t.min())-780,
                old_train=int(state["archive"]["rolling"][:,0,0].sum()),
                new_train=int(state["call"]["rolling"][:,0,0].sum()),max_error=max(errors),
                issued=len(test),missing=sum(r["sign"] is None for r in test),
                old=len(errors)//2,gap_only=sum(r["gap"] and not r["inside"] for r in test),
                target_only=sum(r["inside"] and not r["gap"] for r in test),
                both=sum(r["inside"] and r["gap"] for r in test)))
        if month<12:
            add_training(state,read(month,"stats"),data,start,stop)
    return rows,log


def summarize(rows):
    table = []
    for period,first in [("Nov-Dec",11),("Jun-Dec",6)]:
        for symbol in (*SYMBOLS,"ALL"):
            pool = [r for r in rows if r["month"]>=first and symbol in ("ALL",r["symbol"])]
            for policy in ["archive","rescore","corrected","added","common_refit"]:
                sub = [r for r in pool if (policy not in ("archive","common_refit") or r["old"])
                       and (policy!="added" or not r["old"])]
                valid = [r for r in sub if r["sign"] is not None]
                if not valid:
                    continue
                y = np.array([int(r["sign"]>0) for r in valid])
                fit = "archive" if policy in ("archive","rescore") else "call"
                fields = {k:fit+"_"+k for k in (*MODELS,"past_majority")}
                fields.update(previous="previous",momentum_4h="momentum")
                if policy=="archive":
                    fields.update({k:k for k in valid[0] if k.startswith("old_") or k=="blend_60"})
                values = {k:np.array([r[f] for r in valid],float) for k,f in fields.items()}
                values.update(non_up=np.zeros(len(y)),always_up=np.ones(len(y)))
                for name,p in values.items():
                    if not np.isfinite(p).all():
                        continue
                    hit = (p>=.5)==y
                    balanced = np.mean([hit[y==u].mean() for u in (0,1)]) if len(set(y))==2 else None
                    table.append(dict(period=period,market=symbol,horizon_min=60,lead_min=60,policy=policy,
                        model=name,issued=len(sub),n=len(y),flat=sum(r["sign"]==0 for r in valid),
                        hits=int(hit.sum()),accuracy=float(hit.mean()),balanced=balanced,
                        brier=float(((p-y)**2).mean()) if name in (*MODELS,"blend_60") else None,
                        up=int(y.sum()),up_calls=int((p>=.5).sum())))
    return table


def save(path,rows,append=False):
    header = not append or not path.exists()
    with path.open("a" if append else "w",newline="") as f:
        writer = csv.DictWriter(f,list(dict.fromkeys(k for r in rows for k in r)))
        if header:
            writer.writeheader()
        writer.writerows(rows)


def run(dest):
    if not __debug__:
        raise RuntimeError("Enable assertions")
    dest.mkdir(exist_ok=True)
    ledger = dest/"experiments.csv"
    count = 0
    if ledger.exists():
        with ledger.open(newline="") as f:
            count = sum(1 for _ in csv.DictReader(f))
    date = datetime.now(timezone.utc).isoformat()
    env = "Colab" if "COLAB_RELEASE_TAG" in os.environ else "CPU"
    result = {}
    try:
        rows,folds = replay()
        table = summarize(rows)
        recent = [r for r in table if r["market"]=="ALL" and r["period"]=="Nov-Dec"]
        for policy,_,_ in TRIALS:
            v = {r["model"]:r for r in recent if r["policy"]==policy}
            result[policy] = " | ".join(f"{k} {v[k]['hits']}/{v[k]['n']}" for k in ("rolling","non_up","hourly"))
        a = next(r for r in recent if r["policy"]=="archive" and r["model"]=="rolling")
        assert a["n"]==5238 and round(a["accuracy"]*100,2)==51.95 and round(100*(1-a["up"]/a["n"]),2)==52.18
        assert round(a["balanced"]*100,2)==51.13 and round(a["brier"],6)==.249636
        assert sum(f["old"] for f in folds)==18871
        save(dest/"scores.csv",table)
        save(dest/"folds.csv",folds)
        import pyarrow as pa
        for month in range(6,13):
            part = [r for r in rows if r["month"]==month]
            pq.write_table(pa.Table.from_pylist([{k:v for k,v in r.items() if not k.startswith("old_")
                and k!="blend_60"} for r in part]),dest/f"calls-{month:02}.parquet",compression="zstd")
        for r in recent:
            if r["model"] in ("rolling","non_up","hourly"):
                print(r["policy"],r["model"],r["hits"],r["n"],round(r["accuracy"]*100,4))
    except Exception as exc:
        result = {k:f"FAILED {type(exc).__name__} {exc}" for k,_,_ in TRIALS}
        raise
    finally:
        save(ledger,[dict(date_utc=date,trial_count=count+i,policy=k,hypothesis=h,
             settings=s+", Jun-Dec 2026, 60m lead/horizon, expanding from Jan, monthly update, p>=0.5, 13h skip, fixed legacy ridge",
             results=result.get(k,"interrupted"),runtime=f"{env} {platform.python_version()} numpy {np.__version__}")
             for i,(k,h,s) in enumerate(TRIALS,1)],True)


if __name__=="__main__":
    run(BASE/"results")
