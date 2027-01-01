"""Independent verification of historical Colab exports and the new denominator."""
import csv,json
from datetime import datetime,timezone
from pathlib import Path
import pyarrow.parquet as pq

base = Path(__file__).resolve().parent
folder = base/"inputs"
out = base/"verification"
out.mkdir(exist_ok=True)


def write(name,rows,append=False):
    file = out/name
    header = not append or not file.exists()
    with file.open("a" if append else "w",newline="") as f:
        w = csv.DictWriter(f,list(rows[0]))
        if header:
            w.writeheader()
        w.writerows(rows)


def verify():
    keys,rows = [],[]
    for month in range(6,13):
        start = int(datetime(2026,month,1,tzinfo=timezone.utc).timestamp())//60
        part = lambda key:pq.read_table(folder/f"2026-{month:02}-{key}.parquet").to_pylist()
        exports = part("export")
        archived = {(r["minute"],r["market"]):r for r in exports}
        assert len(archived)==len(exports)
        for r in part("hour"):
            if r["minute"]<start+780:
                continue
            saved = archived.pop((r["minute"],r["market"]),None)
            assert bool(saved)==(not r["gap"] and not r["inside"])
            if saved:
                assert int(r["sign"]>0)==saved["actual_up"] and int(r["sign"]==0)==saved["flat"]
                rows.append(dict(month=month,**saved))
            keys.append({k:r[k] for k in ["sign","market","gap","inside"]}|dict(month=month))
        assert not archived
    summary = []
    for first in (11,6):
        for j,s in enumerate(("BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT","ALL")):
            use = lambda r:r["month"]>=first and j in (r["market"],4)
            sub = [r for r in rows if use(r)]
            eligible = [r for r in keys if use(r)]
            n = len(sub)
            up = sum(r["actual_up"] for r in sub)
            hits = [sum((r["rolling_60"]>=.5)==k and r["actual_up"]==k for r in sub) for k in (0,1)]
            summary.append(dict(period="Nov-Dec" if first==11 else "Jun-Dec",market=s,lead_min=60,horizon_min=60,
                n=n,rolling_hits=sum(hits),rolling=sum(hits)/n,balanced=(hits[0]/(n-up)+hits[1]/up)/2,
                brier=sum((r["rolling_60"]-r["actual_up"])**2 for r in sub)/n,
                non_up_hits=n-up,non_up=(n-up)/n,hourly=sum((r["hourly_60"]>=.5)==r["actual_up"] for r in sub)/n,
                eligible=len(eligible),gap_only=sum(r["gap"] and not r["inside"] for r in eligible),
                target_only=sum(r["inside"] and not r["gap"] for r in eligible),
                both=sum(r["inside"] and r["gap"] for r in eligible),
                missing=sum(r["sign"] is None for r in eligible),
                new_non_up_hits=sum(r["sign"] is not None and r["sign"]<=0 for r in eligible)))
    write("export_check.csv",summary)
    a = summary[4]
    assert (a["n"],summary[9]["n"])==(5238,18871)
    assert (round(a["rolling"]*100,2),round(a["non_up"]*100,2))==(51.95,52.18)
    print(*summary,sep="\n")
    return str(a)


if __name__=="__main__":
    ledger = out/"experiments.csv"
    count = len(ledger.read_text().splitlines()) if ledger.exists() else 1
    try:
        result = verify()
    except Exception as exc:
        result = f"FAILED {type(exc).__name__} {exc}"
        raise
    finally:
        write("experiments.csv",[dict(date_utc=datetime.now(timezone.utc).isoformat(),trial_count=count,
            policy="export_check",hypothesis="Colab scores and keys reconcile with one-minute archive",
            settings="Saved Colab calls only, 60m lead and horizon, threshold 0.5, exclude first 13 hours per month",
            results=result,runtime="Local verification of existing Colab output")],True)
