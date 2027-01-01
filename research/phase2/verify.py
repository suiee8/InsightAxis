"""Audit only aggregate results. Never load historical candles or training partitions."""
from pathlib import Path
import csv, zipfile, io, sys, hashlib, math

HERE=Path(__file__).resolve().parent
NAMES="scores months folds placebo experiments coverage labels sources".split()
MODELS="selected past_majority always_up previous momentum_4h logit_aligned always_down abstain".split()
SYMBOLS=["BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT","ALL"]
def check(rows):
    assert len(rows["coverage"])==194
    for v in rows["coverage"]:
        assert v["last"][:10]<"2026-12-31" and len(v["digest"])==64
    for r in rows["sources"]:
        assert "2026-12-31" not in r["url"] and "2027-" not in r["url"]
        assert not r["url"].endswith("-2026-12.zip")
    trials=[int(z["trial_count"]) for z in rows["experiments"]]
    assert trials==list(range(216,216+len(trials)))
    for f in rows["folds"]:
        assert int(f["earliest_new_call"])-int(f["latest_train_deadline"])>=int(f["h"])
        assert int(f["short"])==int(float(f["prior_recent"])<float(f["prior_full"]))
    for z in rows["labels"]:
        assert sum(int(z[k]) for k in ["up","down","ties","timeouts"])==int(z["n"])
        assert float(z["mean_barrier_bp"])>=18-1e-8
    assert len(rows["scores"])==120
    close=lambda a,b: math.isclose(float(a),float(b),abs_tol=1e-7)
    for h in ("60","240","1440"):
        pool={}
        for s in SYMBOLS:
            sub=lambda name:[z for z in rows[name] if z["market"]==s and z["h"]==h]
            r={z["model"]:z for z in sub("scores")}
            assert set(r)==set(MODELS)
            y=r["selected"]
            n,k=int(y["n"]),int(y["known"])
            assert n>=k>0
            if s=="ALL":
                assert sum(pool.values())==n
            pool[s]=n
            null=sub("placebo")
            assert [int(q["run"]) for q in null]==list(range(101))
            for q in null:
                assert close(q["vs_best"],float(q["selected"])-max(float(q[name]) for name in MODELS[1:]))
            p=sum(float(q["vs_best"])>=float(null[0]["vs_best"])-1e-12 for q in null)/101
            assert close(min(1,15*p),y["selected_adjusted_p"])
            assert sum(int(y[b]) for b in ("up","down","ties","timeouts"))==n
            for key,z in r.items():
                part=[a for a in sub("months") if a["model"]==key]
                for b in ("n","known","priced_trades","trades","double_losses","timeout_trades"):
                    assert sum(int(a[b]) for a in part)==int(z[b])
                assert close(sum(float(a["accuracy"])*int(a["n"]) for a in part)/n,z["accuracy"])
                net=sum(float(a["total_bp"]) for a in part)
                assert close(net/k,z["net_opportunity_bp"]) and close(net/k,null[0][key])
                if int(z["priced_trades"]):
                    assert close(net/int(z["priced_trades"]),z["net_trade_bp"])
                if key=="selected":
                    assert sum(float(a["total_bp"])>0 for a in part)==int(z["selected_positive"])
            assert close(float(r["always_up"]["accuracy"])+float(r["always_down"]["accuracy"])+
                         float(r["abstain"]["accuracy"]),1.)
            assert int(r["always_up"]["double_losses"])==int(y["ties"])
            assert int(r["always_down"]["double_losses"])==int(y["ties"])
            assert int(r["always_up"]["timeout_trades"])==int(y["timeouts"])
    print("Verified",len(rows["scores"]),"comparisons,",len(rows["folds"]),"folds and",
          len(rows["placebo"]),"comparison/null records.",len(trials),"logged trials.")


def verify(bundle=None,digest=None):
    if bundle:
        assert hashlib.sha256(bundle.read_bytes()).hexdigest()==digest
        with zipfile.ZipFile(bundle) as z:
            assert sorted(z.namelist())==sorted(k+".csv" for k in NAMES)
            assert max(e.file_size for e in z.infolist())<10_000_000
            data={name:z.read(name+".csv") for name in NAMES}
    else:
        data={name:(HERE/"report"/(name+".csv")).read_bytes() for name in NAMES}
    rows={key:list(csv.DictReader(io.StringIO(value.decode()))) for key,value in data.items()}
    check(rows)
    if bundle:
        (HERE/"report").mkdir(exist_ok=True)
        for key,b in data.items():
            path=HERE/"report"/(key+".csv")
            assert not path.exists() or path.read_bytes()==b
            path.write_bytes(b)
    return rows


if __name__=="__main__":
    verify(Path(sys.argv[1]),sys.argv[2]) if len(sys.argv)>1 else verify()
