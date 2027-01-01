"""Cross-check aggregate exports only. No model fitting or access to training files."""
from pathlib import Path
from hashlib import sha256
import csv
import io
from math import isclose, isfinite
import sys
import zipfile

FILES = "experiments scores coverage sources diagnostics folds months placebo power".split()
SYMBOLS = ("BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT")
MODELS = ("selected","past_majority","always_up","previous","momentum_4h","logit_hourly","always_non_up")
DEST = Path(__file__).resolve().parent/"report"


def check(rows):
    exp = rows["experiments"]
    counts = [int(r["trial_count"]) for r in exp]
    assert counts == list(range(7,7+len(exp)))
    for row in exp:
        assert all(row[k] for k in ["date_utc","hypothesis","settings","results"])
    for r in rows["folds"]:
        assert int(r["last_train_end"])+60<=int(r["first_new_call"])==int(r["first_new_open"])-60
        assert int(r["first_new_call"])-int(r["last_train_end"])==int(r["embargo"])
        assert (float(r["prior_brier_sum_short"]) < float(r["prior_brier_sum_full"])) == (r["choice"]=="6m")
    for r in rows["sources"]:
        assert "2026-12-31" not in r["url"]
        assert "2027-" not in r["url"]
        assert not r["url"].endswith("-2026-12.zip")
        if r["status"]=="200":
            assert len(r["sha256"])==64 and int(r["rows"])>0
    for r in rows["coverage"]:
        assert r["last"][:10]<"2026-12-31" and len(r["digest"])==64
    assert set(r["market"] for r in rows["coverage"])==set(SYMBOLS)
    out = {}
    for symbol in (*SYMBOLS,"ALL"):
        def sub(tab):
            return [r for r in rows[tab] if r["market"]==symbol]
        scores = {r["model"]:r for r in sub("scores")}
        assert len(sub("scores"))==len(MODELS) and set(scores)==set(MODELS)
        selected = scores["selected"]
        n,priced = int(selected["n"]),int(selected["priced"])
        assert 0<priced<=n
        if symbol.startswith("XA"):
            assert selected["history"]=="insufficient history"
        if symbol!="ALL":
            diag, = sub("diagnostics")
            assert int(diag["issued"])-int(diag["missing"])==n
            assert n-int(diag["unpriced"])==priced
        else:
            assert n==sum(int(z["n"]) for z in out.values())
            assert priced==sum(int(z["priced"]) for z in out.values())
        for model,score in scores.items():
            parts = [r for r in sub("months") if r["model"]==model]
            assert (int(score["n"]),int(score["priced"]))==(n,priced)
            assert int(score["horizon_min"])==int(score["lead_min"])==60
            for col,metric in [("n","accuracy"),("priced","net_bp"),("n","gross_bp"),("n","brier")]:
                value = sum(float(r[metric])*int(r[col]) for r in parts if int(r[col]))
                assert sum(int(r[col]) for r in parts)==int(score[col])
                assert isclose(value/int(score[col]),float(score[metric]),abs_tol=1e-8)
            assert isclose(float(score["fee_slip_only_bp"]),float(score["gross_bp"])-12,abs_tol=1e-8)
            if model=="selected":
                valid=[r for r in parts if int(r["priced"])]
                assert len(valid)==int(selected["priced_months"])
                assert sum(float(r["net_bp"])>0 for r in valid)==int(selected["selected_positive_months"])
                valid.remove(max(valid,key=lambda r:float(r["net_bp"])))
                mean=sum(float(r["net_bp"])*int(r["priced"]) for r in valid)/sum(int(r["priced"]) for r in valid)
                assert isclose(mean,float(selected["selected_ex_best_bp"]),abs_tol=1e-8)
        assert isclose(float(scores["always_up"]["accuracy"])+float(scores["always_non_up"]["accuracy"]),1.)
        assert isclose(float(scores["always_up"]["net_bp"])+float(scores["always_non_up"]["net_bp"]),-24,abs_tol=1e-8)
        null = sub("placebo")
        assert [int(r["run"]) for r in null]==list(range(101))
        for line in null:
            best = max(float(line[key+"_bp"]) for key in MODELS[1:])
            assert isclose(float(line["net_bp"])-best,float(line["diff_best_bp"]),abs_tol=1e-8)
        assert isclose(float(null[0]["net_bp"]),float(selected["net_bp"]),abs_tol=1e-8)
        diff = [float(r["diff_best_bp"]) for r in null]
        assert all(map(isfinite,diff))
        p = (1+sum(v>=diff[0] for v in diff[1:]))/len(diff)
        assert isclose(p,float(selected["selected_placebo_p"]),abs_tol=1e-9)
        assert isclose(min(1,p*5),float(selected["selected_adjusted_p"]),abs_tol=1e-9)
        out[symbol]=selected
    print(len(rows["folds"]),"monthly refreshes,",len(rows["scores"]),"comparisons,",
          len(rows["placebo"]),"real and null rows checked.")


def verify(bundle=None, expected=None):
    if bundle:
        assert expected and sha256(bundle.read_bytes()).hexdigest()==expected
        with zipfile.ZipFile(bundle) as z:
            assert sorted(z.namelist())==sorted(key+".csv" for key in FILES)
            assert max(r.file_size for r in z.infolist())<8_000_000
            data = {key:z.read(key+".csv") for key in FILES}
    else:
        data = {key:(DEST/(key+".csv")).read_bytes() for key in FILES}
    rows = {key:list(csv.DictReader(io.StringIO(raw.decode()))) for key,raw in data.items()}
    check(rows)
    if bundle:
        DEST.mkdir(exist_ok=True)
        for key,b in data.items():
            path = DEST/(key+".csv")
            if path.exists() and path.read_bytes()!=b:
                raise ValueError("An earlier report is present. Archive it first.")
            path.write_bytes(b)
    return rows


if __name__=="__main__":
    verify(Path(sys.argv[1]),sys.argv[2]) if len(sys.argv)>1 else verify()
