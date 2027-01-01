"""Independently reconcile the aggregate Colab export against Phase 2."""
from pathlib import Path
import csv, zipfile, io, sys, hashlib, math
here=Path(__file__).resolve().parent
keys="scores months folds placebo experiments availability sources macro_sources".split()
design="returns flow funding_premium position btc_lead calendar macro".split()
def verify():
    zpath=here/"InsightAxis-Phase3-Report.zip"
    if len(sys.argv)>1:
        assert Path(sys.argv[1]).resolve()==zpath
        assert hashlib.sha256(zpath.read_bytes()).hexdigest()==sys.argv[2]
    with zipfile.ZipFile(zpath) as z:
        assert sorted(z.namelist())==sorted(k+".csv" for k in keys)
        assert max(e.file_size for e in z.infolist())<10_000_000
        content={k:z.read(k+".csv") for k in keys}
    tables={k:list(csv.DictReader(io.StringIO(v.decode()))) for k,v in content.items()}
    p2=list(csv.DictReader((here.parent/"phase2/report/scores.csv").open()))
    assert len(tables["availability"])==192 and all(x["future_invariance"]=="True" for x in tables["availability"])
    assert sum(int(x["n"]) for x in tables["availability"])==810931
    assert len(tables["scores"])==105 and len(tables["placebo"])==1515
    assert len(tables["folds"])==562 and all(int(x["embargo"])>=int(x["h"]) for x in tables["folds"])
    assert max(x["date"] for x in tables["sources"]+tables["macro_sources"])<"2026-12-31"
    log=[int(x["trial_count"]) for x in tables["experiments"]]
    assert log==list(range(522,522+len(log)))
    def eq(x,y):
        assert math.isclose(float(x),float(y),abs_tol=1e-7),(x,y)
    for h in ("60","240","1440"):
        for s in ("BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT","ALL"):
            sub=lambda t:[a for a in t if a["market"]==s and a["h"]==h]
            control={k["model"]:float(k["net_opportunity_bp"]) for k in sub(p2)}
            scores=sub(tables["scores"])
            assert [a["model"] for a in scores]==design
            nulls=sub(tables["placebo"])
            assert [int(a["run"]) for a in nulls]==list(range(101))
            prev=control["selected"]
            for x in scores:
                k=x["model"]
                m=[u for u in sub(tables["months"]) if u["model"]==k]
                for col in ["n","trades","priced_trades","known","timeout_trades","double_losses"]:
                    assert sum(int(a[col]) for a in m)==int(x[col])
                total=sum(float(a["total_bp"]) for a in m)
                eq(total/int(x["known"]),x["net_opportunity_bp"])
                eq(total/int(x["priced_trades"]),x["net_trade_bp"])
                eq(sum(float(a["accuracy"])*int(a["n"]) for a in m)/int(x["n"]),x["accuracy"])
                eq(sum(float(a["total_bp"])>0 for a in m),x["positive"])
                new=float(x["net_opportunity_bp"])
                eq(new-prev,x["delta_bp"])
                eq(new-max(control.values()),x["best_bp"])
                eq(x["best_bp"],nulls[0][k])
                eq((1+sum(float(a[k])>=float(nulls[0][k])-1e-10 for a in nulls[1:]))/101,x["null_p"])
                eq(min(1,105*float(x["null_p"])),x["adjusted_p"])
                assert x["pass_all"]=="False" and x["economic_pass"]=="False"
                prev=new
    folder=here/"report"
    folder.mkdir(exist_ok=True)
    for k,v in content.items():
        file=folder/(k+".csv")
        assert not file.exists() or file.read_bytes()==v
        file.write_bytes(v)
    print("Verified 105 comparisons, 562 folds, 192 leakage checks, 1515 observed/null records. Trials",log[0],log[-1])
if __name__=="__main__":
    verify()
