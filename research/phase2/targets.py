"""Historical research only. Run in hosted CPU Colab. All times UTC."""
from ia_sources import (pd,np, Path,ms,MIN,MARKETS,DECM,STOP,HOST,KCOL,prices,archive,
                        get,sha256,io,zipfile,record,now,ThreadPoolExecutor,
                        funding_cost,funding_api,cpu_only,trial,OUT,ROOT,past)
import shutil, os, json
from datetime import datetime,timezone

FEE,SLIP=10.,2.
HORIZONS=(60,240,1440)
RAW=ROOT/"minutes"
ROWS=ROOT/"targets"
CLOUD=Path("/content/drive/MyDrive/InsightAxis-Research")
RUN=ROOT/"run.txt"
LEAD=60
FIRST=pd.Timestamp("2019-12-31",tz="UTC")


def init():
    cpu_only()
    for p in (OUT,RAW,ROWS):
        p.mkdir(exist_ok=True,parents=True)
    if not RUN.exists():
        RUN.write_text("Phase2-"+datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S"))
    return RUN.read_text()


def source_part(item):
    s,a,b=item
    assert s in MARKETS and FIRST<=a<b<=STOP
    if a==FIRST:
        assert b==pd.Timestamp("2020-01-01",tz="UTC") and s in MARKETS[:2]
        url=HOST+f"daily/klines/{s}/1m/{s}-1m-2019-12-31.zip"
        blob,http=get(url)
        check,_=get(url+".CHECKSUM")
        digest=sha256(blob).hexdigest()
        assert digest==check.decode().split()[0]
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            assert len(z.infolist())==1 and z.infolist()[0].file_size<32000000
            body=z.read(z.infolist()[0])
        c=pd.read_csv(io.BytesIO(body),header=None,skiprows=int(not body[:1].isdigit()))
        c.columns=KCOL
        receipt=(url,http,digest,len(c))
    else:
        c,receipt=archive(s,a,b,False)
    if c is None:
        raise ValueError(f"Unavailable candle file: {receipt[:2]}")
    v=prices(c,a,b)
    v["high"]=c.high.to_numpy()
    v["low"]=c.low.to_numpy()
    assert (v.high>=v[["open","close"]].max(axis=1)).all()
    assert (v.low<=v[["open","close"]].min(axis=1)).all()
    return v,receipt


def fetch_one(job):
    s,a,b=job
    path=RAW/f"{s}-{a:%Y-%m}.parquet"
    meta=path.with_suffix(".json")
    if path.exists() and meta.exists():
        r=json.loads(meta.read_text())
        assert sha256(path.read_bytes()).hexdigest()==r["digest"]
        return r
    items=[job] if a<DECM else [(s,d,d+pd.Timedelta(days=1))
                        for d in pd.date_range(a,b,inclusive="left")]
    blocks,receipts=zip(*(source_part(item) for item in items))
    p=pd.concat(blocks)
    assert p.index.is_monotonic_increasing and p.index.is_unique
    f=None
    fsource=("unavailable for 2019 initialization","not used","",0)
    if a!=FIRST:
        if a<DECM:
            f,fsource=archive(s,a,b,True)
        if f is None:
            f,fsource=funding_api(s,a,b)
        if f is not None:
            assert ((f.ms>=ms(a))&(f.ms<ms(b))).all()
    hours=np.arange(ms(a)//MIN,ms(b)//MIN,60)
    rates,n=funding_cost(f,hours,int(p.index.min())*MIN,ms(b))
    p["funding"]=0.
    idx=p.index[p.index%60==0]
    p.loc[idx,"funding"]=rates[(idx-hours[0])//60]
    p.index.name="minute"
    p.to_parquet(path,compression="zstd")
    r=dict(market=s,month=a.strftime("%Y-%m"),count=len(p),
           first=str(pd.to_datetime(p.index.min(),unit="m",utc=True)),
           last=str(pd.to_datetime(p.index.max(),unit="m",utc=True)),
           events=n,unknown_hours=int(np.isnan(rates).sum()),
           digest=sha256(path.read_bytes()).hexdigest(),receipts=[*receipts,fsource])
    meta.write_text(json.dumps(r))
    return r


def acquire():
    with trial("Validate monthly minutes and funding for the 3 barrier targets",
               "2019-12-31 through 2026-12-30 inclusive, UTC SHA256, public UM, no later files") as log:
        months=[FIRST]+list(pd.date_range("2020-01-01",STOP.tz_localize(None),freq="MS",tz="UTC"))
        jobs=[(s,a,min(a+pd.offsets.MonthBegin(),STOP)) for a in months
              for s in MARKETS if a.year>=2026 or s in MARKETS[:2]]
        assert len(jobs)==194
        records=[]
        with ThreadPoolExecutor(max_workers=4) as pool:
            for r in pool.map(fetch_one,jobs):
                records.append(r)
                if len(records)%20==0 or len(records)==len(jobs):
                    print("Verified",len(records),"of",len(jobs),r["month"],flush=True)
        coverage=pd.DataFrame(records).drop(columns="receipts")
        coverage.to_csv(OUT/"coverage.csv",index=False)
        pd.DataFrame([dict(market=r["market"],month=r["month"],url=u,status=v,sha256=d,rows=n)
                      for r in records for u,v,d,n in r["receipts"]]).to_csv(OUT/"sources.csv",index=False)
        log.update(partitions=len(records),minutes=int(coverage["count"].sum()))
        print(log)


def inputs(x,k,h):
    # A forecast made at T-60 may use only bars strictly before that boundary.
    cut=k-LEAD
    assert h in HORIZONS and cut.min()>=max(720,30*h) and cut.max()<=len(x)
    prior=x[:cut.max()]
    ok,code=past(prior[:,:3],k)
    starts=cut[:,None]-np.arange(1,31)*h
    bad=np.r_[0,np.cumsum(~np.isfinite(prior[:,0])|~np.isfinite(prior[:,1]))]
    ok &= bad[cut]==bad[cut-30*h]
    changes=prior[starts+h-1,1]/prior[starts,0]-1
    sigma=changes.std(axis=1,ddof=1)
    barrier=np.maximum(1.5*(FEE+SLIP),.5*sigma*10000)
    return ok,code,barrier


def settle(x,k,h,b):
    # Column order is open / close / active / high / low / signed funding rate.
    assert k.min()>=0 and (k+h).max()<=len(x) and np.all(b>0)
    px=x[k,0]
    idx=k[:,None]+np.arange(h)
    upper=x[idx,3]>=px[:,None]*(1+b[:,None]/10000)
    lower=x[idx,4]<=px[:,None]*(1-b[:,None]/10000)
    u=np.where(upper.any(1),upper.argmax(1),h)
    d=np.where(lower.any(1),lower.argmax(1),h)
    dt=np.minimum(np.minimum(u,d)+1,h)
    timeout=(u==h)&(d==h)
    tie=(u==d)&~timeout
    sign=(u<d).astype(int)-(d<u).astype(int)
    ret=np.where(timeout,(x[k+h-1,1]/px-1)*10000,b*sign)
    alive=np.arange(h)<dt[:,None]
    valid=(~alive | (np.isfinite(x[idx,3])&np.isfinite(x[idx,4]))).all(1)
    if not valid.all() or not np.isfinite(ret).all():
        raise ValueError("Missing minute inside required path")
    funding=np.where(alive,x[idx,5],0.).sum(1)*10000
    return sign,tie,timeout,dt,ret,funding


def pnl(action,ret,tie,barrier,funding):
    gross=np.where(tie,-barrier,action*ret)
    return np.where(action==0,0.,gross-FEE-SLIP-action*funding)


def targets():
    with trial("Build three-way first-touch labels and verify elapsed time",
               "1/4/24h, 30 completed same-horizon simple returns, sample SD, max(18bp,0.5 SD), 60m lead") as log:
        cover=pd.read_csv(OUT/"coverage.csv")
        review=[]
        for s in MARKETS:
            tail=pd.DataFrame()
            for r in cover[cover.market==s].itertuples():
                path=RAW/f"{s}-{r.month}.parquet"
                today=pd.read_parquet(path)
                a=pd.Timestamp(r.month+"-01",tz="UTC")
                b=min(a+pd.offsets.MonthBegin(),STOP)
                lo,hi=ms(a)//MIN,ms(b)//MIN
                start=max(lo-30*1440-60,int(tail.index.min()) if len(tail) else int(today.index.min()))
                grid=pd.concat([tail,today]).reindex(np.arange(start,hi))
                tail=grid.iloc[-(30*1440+60):].copy()
                x=grid[["open","close","active","high","low","funding"]].astype(float).to_numpy()
                parts=[]
                for h in HORIZONS:
                    first=max(lo,start+30*h+LEAD)
                    t=np.arange(((first+29)//30)*30,hi-h+1,30,dtype=np.int64)
                    if not len(t):
                        continue
                    ok,code,barrier=inputs(x,t-start,h)
                    t,code,barrier=t[ok],code[ok],barrier[ok]
                    if not len(t):
                        continue
                    outcomes=[settle(x,t[i:i+128]-start,h,barrier[i:i+128]) for i in range(0,len(t),128)]
                    y,tie,timeout,dt,ret,fund=map(np.concatenate,zip(*outcomes))
                    assert (t+h<=hi).all() and (t>=lo).all() and (dt<=h).all()
                    assert np.array_equal(y==0,tie|timeout)
                    z=pd.DataFrame(dict(t=t,h=h,code=code,barrier=barrier,y=y,tie=tie,
                                        timeout=timeout,elapsed=dt,ret=ret,funding=fund))
                    parts.append(z)
                    review.append(dict(market=s,month=r.month,h=h,n=len(t),up=int((y==1).sum()),
                        down=int((y==-1).sum()),ties=int(tie.sum()),timeouts=int(timeout.sum()),
                        unknown=int(np.isnan(fund).sum()),mean_barrier_bp=barrier.mean()))
                if parts:
                    pd.concat(parts).to_parquet(ROWS/path.name,index=False,compression="zstd")
            print("Labels checked",s,flush=True)
        z=pd.DataFrame(review)
        z.to_csv(OUT/"labels.csv",index=False)
        log.update(rows=int(z.n.sum()),ties=int(z.ties.sum()),timeouts=int(z.timeouts.sum()))
        print(log)


def store_drive():
    cpu_only()
    drive=Path("/content/drive")
    if not (os.path.ismount(drive) and (drive/"MyDrive").is_dir()):
        print("DRIVE NOT CONNECTED. Cloud runtime only. Connect Drive and rerun this storage cell.")
        return
    dest=CLOUD/RUN.read_text()
    dest.mkdir(exist_ok=True,parents=True)
    files=sorted(f for p in [RAW,ROWS,OUT] for f in p.iterdir() if f.is_file()
                 and f.suffix in (".json",".parquet",".csv"))
    manifest={str(f.relative_to(ROOT)):sha256(f.read_bytes()).hexdigest() for f in files}
    assert len(list(RAW.glob("*.parquet")))==194 and len(list(ROWS.glob("*.parquet")))>180
    tag=datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    bundle=dest/f"Phase2-{tag}.zip"
    with zipfile.ZipFile(bundle,"x",compression=zipfile.ZIP_STORED,allowZip64=True) as z:
        for f in files:
            z.write(f,str(f.relative_to(ROOT)))
        z.writestr("manifest.json",json.dumps(manifest,indent=2))
    with zipfile.ZipFile(bundle) as z:
        assert len(z.namelist())==len(files)+1
        for k,v in manifest.items():
            assert sha256(z.read(k)).hexdigest()==v
    shutil.copytree(OUT,dest/("reports-"+tag))
    print("VERIFIED DRIVE",bundle,len(files),"members",bundle.stat().st_size,"bytes")
