"""Additional historical inputs. Hosted CPU only. Do not emit observations."""
from ia_sources import *
from ia_targets import FIRST, RAW, ROWS, OUT as R2, ROOT as P2, HORIZONS
import json
from email.utils import parsedate_to_datetime
from concurrent.futures import ThreadPoolExecutor
from threading import local

P3=Path("/content/InsightAxis-Phase3")
AUX=P3/"inputs"
FEAT=P3/"features"
REP=P3/"report"
THREAD=local()
M0=pd.Timestamp("2020-01-01",tz="UTC")
def init3():
    cpu_only()
    assert P3.resolve()==P3
    for path in (AUX,FEAT,REP):
        path.mkdir(exist_ok=True,parents=True)
    if not (P3/"run.txt").exists():
        (P3/"run.txt").write_text("Phase3-"+datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S"))


@contextmanager
def log3(hypothesis,settings):
    ledger=REP/"experiments.csv"
    count=int(pd.read_csv(ledger if ledger.exists() else R2/"experiments.csv").trial_count.max())
    info={}
    date=now()
    try:
        yield info
    except BaseException as e:
        info["failure"]=f"{type(e).__name__} {e}"[:220]
        raise
    finally:
        record(ledger,date_utc=date,trial_count=count+1,hypothesis=hypothesis,settings=settings,
               results=str(info),runtime="Colab CPU "+platform.python_version())


def link(s,day,kind):
    assert s in MARKETS and M0<=day<STOP and day==day.normalize()
    assert kind in ("klines","premiumIndexKlines","metrics")
    daily=(kind=="metrics" or day>=DECM)
    until=day+pd.Timedelta(days=1) if daily else day+pd.offsets.MonthBegin()
    assert until<=STOP and (daily or day.day==1)
    freq,stamp=("daily",day.strftime("%Y-%m-%d")) if daily else ("monthly",day.strftime("%Y-%m"))
    tail=f"{s}-metrics" if kind=="metrics" else f"1m/{s}-1m"
    return HOST+f"{freq}/{kind}/{s}/{tail}-{stamp}.zip",until


def read_one(item):
    s,d,kind=item
    url,end=link(s,d,kind)
    r=dict(market=s,date=str(d.date()),feed=kind,status="",sha256="",updated="",rows=0)
    if not hasattr(THREAD,"session"):
        THREAD.session=requests.Session()
    for attempt in range(3):
        try:
            res=THREAD.session.get(url,timeout=(6,25),allow_redirects=False)
            r["status"]=str(res.status_code)
            if res.status_code in (403,404,451):
                return r,None
            if res.status_code==429:
                time.sleep(min(60,int(res.headers.get("Retry-After","15"))))
            res.raise_for_status()
            assert res.status_code==200
            break
        except Exception:
            if attempt==2:
                r["status"]="transport_failure"
                return r,None
            time.sleep(2**attempt)
    raw=res.content
    r["sha256"]=sha256(raw).hexdigest()
    r["updated"]=res.headers.get("Last-Modified","")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert len(z.infolist())==1 and z.infolist()[0].file_size<32000000
        buf=z.read(z.infolist()[0])
    if kind=="metrics":
        if not r["updated"] or not buf.strip():
            r["status"]="no_publication_or_content"
            return r,None
        stamp=int(parsedate_to_datetime(r["updated"]).timestamp())//60+1
        # This dated file is observable only following its recorded upload.
        # Exclude snapshots that were subsequently revised more than 72h later.
        if stamp>=ms(end)//MIN+4320 or stamp>=ms(STOP)//MIN:
            r["status"]="stale_revision"
            return r,None
        z=pd.read_csv(io.BytesIO(buf))
        needed=["create_time","symbol","sum_open_interest","count_long_short_ratio"]
        if not set(needed)<=set(z) or z.empty:
            r["status"]="schema_or_empty"
            return r,None
        x=z[z.symbol==s].copy()
        ts=pd.to_datetime(x.create_time,utc=True,errors="coerce")
        x=x[(ts>=d)&(ts<end)].sort_values("create_time")
        r["rows"]=len(x)
        if len(x)<2:
            return r,None
        oi=pd.to_numeric(x.sum_open_interest,errors="coerce")
        ratio=pd.to_numeric(x.count_long_short_ratio,errors="coerce")
        if not (min(oi.iloc[0],oi.iloc[-1],ratio.iloc[-1])>0 and np.isfinite([oi.iloc[0],oi.iloc[-1],ratio.iloc[-1]]).all()):
            return r,None
        return r,pd.DataFrame([dict(observed=ms(end)//MIN,known=max(stamp,ms(end)//MIN),
             oi=np.log(oi.iloc[-1]/oi.iloc[0]),ratio=np.log(ratio.iloc[-1]))])
    q=pd.read_csv(io.BytesIO(buf),header=None,skiprows=int(not buf[:1].isdigit()))
    q.columns=KCOL
    t=q.ms.to_numpy(np.int64)
    assert len(t)>0 and (np.diff(t)>0).all() and (t%MIN==0).all()
    assert ms(d)<=t[0]<=t[-1]<ms(end) and (q.close_ms==t+MIN-1).all()
    r["rows"]=len(q)
    if kind=="klines":
        return r,pd.DataFrame(dict(volume=q.volume,buy=q.buy,trades=q.trades),index=q.index).set_axis(t//MIN)
    return r,pd.DataFrame({"premium":q.close.to_numpy(float)},index=t//MIN)


def collect():
    init3()
    with log3("Check order flow, premium and timestamped positioning coverage",
              "UTC month, >=2020-01, prior upload required for metrics, 72h freshness, through 2026-12-30") as info:
        cover=pd.read_csv(R2/"coverage.csv")
        receipts=pd.read_csv(R2/"sources.csv")
        hashes=set(receipts.sha256.dropna())
        logs=[]
        with ThreadPoolExecutor(8) as ex:
            for row in cover.itertuples():
                if row.month=="2019-12":
                    continue
                sym=row.market
                base=AUX/f"{sym}-{row.month}"
                out=base.with_suffix(".parquet")
                meta=base.with_suffix(".json")
                metric=base.with_suffix(".metrics.parquet")
                if out.exists() and metric.exists() and meta.exists():
                    logs.extend(json.loads(meta.read_text()))
                    continue
                a=pd.Timestamp(row.month+"-01",tz="UTC")
                b=min(a+pd.offsets.MonthBegin(),STOP)
                days=list(pd.date_range(a,b,inclusive="left"))
                jobs=[(sym,d,k) for k in ("klines","premiumIndexKlines") for d in (days if a>=DECM else [a])]
                jobs.extend((sym,d,"metrics") for d in days)
                parts={k:[] for k in ("klines","premiumIndexKlines","metrics")}
                rec=[]
                for r,z in ex.map(read_one,jobs):
                    if r["feed"]=="klines":
                        assert z is not None and r["sha256"] in hashes, "Contract archive mismatch"
                    rec.append(r)
                    if z is not None:
                        parts[r["feed"]].append(z)
                flow=pd.concat(parts["klines"])
                if parts["premiumIndexKlines"]:
                    flow=flow.join(pd.concat(parts["premiumIndexKlines"]),how="left")
                else:
                    flow["premium"]=np.nan
                assert flow.index.is_unique and len(flow)==row.count
                mm=pd.concat(parts["metrics"]) if parts["metrics"] else pd.DataFrame(columns=["observed","known","oi","ratio"])
                flow.to_parquet(out,compression="zstd")
                mm.to_parquet(metric,index=False,compression="zstd")
                meta.write_text(json.dumps(rec))
                logs.extend(rec)
                if row.month.endswith(("06","12")):
                    print("P3 input",row.month,sym,len(logs),flush=True)
        z=pd.DataFrame(logs)
        z.to_csv(REP/"sources.csv",index=False)
        info.update({str(k):int(v) for k,v in z.groupby(["feed","status"]).size().items()})
        print("Input audit",info,flush=True)
