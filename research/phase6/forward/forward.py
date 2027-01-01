"""One scheduled UTC observation, paper only, never accepts a past decision time."""
import io,json,hashlib,zipfile,os,time
from datetime import datetime,timezone
from pathlib import Path
from email.utils import parsedate_to_datetime
import pandas as pd
import numpy as np
import requests
from google.colab import drive
assert os.environ.get('COLAB_RELEASE_TAG') and not Path('/dev/nvidia0').exists()
assert os.getenv('COLAB_GPU','0') in ('0','') and not os.getenv('TPU_NAME') and not os.getenv('COLAB_TPU_ADDR')
read=zipfile.ZipFile(io.BytesIO(payload)).read
sha=lambda b:hashlib.sha256(b).hexdigest()
defs=json.loads(read('definitions.json'))
for k in ('rules.py','engine.py'):assert sha(read(k))==defs[k]
exec(read('rules.py'))
exec(read('engine.py'))
reg=pd.read_csv(io.BytesIO(read('registration.csv')))
assert reg.trial.tolist()==list(range(934,950))
now=lambda:datetime.now(timezone.utc)
minute=lambda d:int(pd.Timestamp(d,tz='UTC').timestamp()//60)
day=now().date().isoformat()
cut=minute(day)+1380
entry=cut+60
assert '2027-01-01'<=day<='2027-12-31'
mount=Path('/content/drive')
if not (mount/'MyDrive').is_dir():drive.mount(str(mount))
root=mount/'MyDrive'/'InsightAxis-Research'
out=root/'Phase6-paper-2027'
out.mkdir(exist_ok=True)
def once(path,blob):
    with path.open('xb') as f:f.write(blob)
    assert path.read_bytes()==blob
def obj(value):
    return json.dumps(value,sort_keys=True,allow_nan=False).encode()
if not (out/'frozen.zip').exists():
    once(out/'frozen.zip',payload)
assert sha((out/'frozen.zip').read_bytes())==sha(payload)
def due(h):
    start=pd.Timestamp(day,tz='UTC').replace(day=1)
    end=start+pd.offsets.MonthBegin()
    return entry%h==0 and entry>=int(start.timestamp()//60)+h+60 and entry+h<=int(end.timestamp()//60)
def annual_daily(s):
    # Cache only closed pre-freeze daily bars and the last 91 days of minute prices.
    f=out/(s+'-seed.zip')
    if not f.exists():
        hashes=json.loads(read('sources.json'))['sha256']
        bars=[];tails=[]
        with zipfile.ZipFile(root/'Phase2-20261231-182819'/'Phase2-20261231-185607.zip') as z:
            for dt in pd.date_range('2020-01','2026-12',freq='MS'):
                k=f'minutes/{s}-{str(dt)[:7]}.parquet'
                b=z.read(k)
                assert sha(b)==hashes[k]
                g=pd.read_parquet(io.BytesIO(b))
                a=minute(str(dt));end=min(minute(str(dt+pd.offsets.MonthBegin())),minute('2026-12-31'))
                g=g.reindex(range(a,end))
                bars.extend(aggregate(g))
                if dt.year==2026 and dt.month>=9:tails.append(g[['open','close','active']])
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
            z.writestr('daily.json',json.dumps(bars))
            z.writestr('tail',pd.concat(tails).to_parquet())
        once(f,buf.getvalue())
    with zipfile.ZipFile(f) as z:
        return json.loads(z.read('daily.json')),pd.read_parquet(io.BytesIO(z.read('tail')))
def aggregate(g):
    for d,q in g.groupby(g.index//1440):
        if len(q)==1440:
            yield (int(d+1)*1440,float(q.open.iloc[0]),float(q.high.max()),float(q.low.min()),float(q.close.iloc[-1]),int(q.active.eq(1).sum()))
def candles(s,start,end):
    path=out/f'{s}-{start}-{end}.parquet'
    if not path.exists():
        resp=requests.get('https://fapi.binance.com/fapi/v1/klines',params=dict(symbol=s,interval='1m',startTime=start*60000,endTime=end*60000-1,limit=1500),timeout=12)
        resp.raise_for_status()
        v=np.array(resp.json(),dtype=float)
        assert v.shape==(end-start,12) and np.isfinite(v).all()
        assert np.array_equal(v[:,0],np.arange(start,end)*60000) and (v[:,6]==v[:,0]+59999).all()
        assert (v[:,3]>0).all() and (v[:,3]<=v[:,[1,4]].min(1)).all() and (v[:,2]>=v[:,[1,4]].max(1)).all()
        g=pd.DataFrame(v[:,[1,2,3,4,5,8,9]],columns=['open','high','low','close','volume','trades','buy'],index=range(start,end))
        g['active']=(v[:,[5,7,8]]>0).all(1)
        once(path,g.to_parquet())
    return pd.read_parquet(path)
def positioning(s):
    for lag in range(3):
        end=cut-1380-lag*1440
        date=str(pd.Timestamp(end-1440,unit='m',tz='UTC'))[:10]
        url=f'https://data.binance.vision/data/futures/um/daily/metrics/{s}/{s}-metrics-{date}.zip'
        try:
            r=requests.get(url,timeout=8)
            r.raise_for_status()
            modified=int(parsedate_to_datetime(r.headers['Last-Modified']).timestamp()//60)+1
            if modified>cut:continue
            digest=sha(r.content)
            if requests.get(url+'.CHECKSUM',timeout=8).text.split()[0]!=digest:continue
            a=pd.read_csv(io.BytesIO(r.content),compression='zip')
            a=a[a.symbol==s].sort_values('create_time')
            if a.create_time.nunique()<2 or a.groupby('create_time').sum_open_interest.nunique().max()>1:continue
            x=a.sum_open_interest.to_numpy(float)[[0,-1]]
            if np.isfinite(x).all() and (x>0).all():
                return float(np.log(x[1]/x[0])),digest
        except Exception:continue
    return None,None
def observe(s):
    bars,tail=annual_daily(s)
    engine=Daily(Structure)
    for row in bars:engine.push(*row)
    pieces=[tail]
    for a in range(minute('2026-12-31'),cut,1440):
        if time.time()>=entry*60-90:raise TimeoutError()
        d=candles(s,a,min(a+1440,cut))
        for row in aggregate(d):signals=engine.push(*row)
        if a>=cut-92*1440:pieces.append(d)
    g=pd.concat(pieces).tail(90*1440)
    assert np.array_equal(g.index,np.arange(cut-len(g),cut)) and len(g)==90*1440
    assert g.active.tail(720).all()
    values=dict(zip(RULES[:3],map(int,signals)))
    if engine.engine.prev is None or len(engine.closes)<21:
        values['Momentum']=None
    if engine.engine.atr is None:
        values['Break']=values['Wave3']=None
    q=g.tail(1500)
    r=np.log(q.close.to_numpy()[59::60]/q.open.to_numpy()[::60])
    v=q.tail(60)
    share=v.buy.sum()/v.volume.sum()
    intensity=np.log((1+v.trades.sum())/(1+q.trades.tail(720).sum()/12))
    oi,digest=positioning(s)
    values['Unwind']=None
    if oi is not None and q.active.all():
        x6,x7,x13=np.clip([6*share-3,intensity,10*oi],-3,3).astype('float32')
        values['Unwind']=int(unwind(*[np.array([a]) for a in (r[-1],r[:-1].std(ddof=1),x6,x7,1,x13,1)])[0])
    barriers={}
    for h in (1440,4320):
        j=cut-h*np.arange(1,31)
        ret=g.loc[j+h-1,'close'].to_numpy()/g.loc[j,'open'].to_numpy()-1
        assert np.isfinite(ret).all()
        barriers[h]=max(18.,5000*ret.std(ddof=1))
    return values,barriers,digest
def capture():
    if not cut*60<=time.time()<entry*60:
        for s in reg.market.unique():
            bars,tail=annual_daily(s)
            assert len(bars)>2500 and len(tail)>=90*1440
            print('SEED VERIFIED',s,len(bars),sha((out/(s+'-seed.zip')).read_bytes()),flush=True)
        print('OUTSIDE WINDOW. Frozen package verified. No observation written.',sha(payload))
        return
    path=out/(day+'.json')
    if path.exists():
        print('ALREADY CAPTURED',day,sha(path.read_bytes()))
        return
    rows=[]
    for s,q in reg.groupby('market'):
        vals={};bar={};oi=None;error=None
        if any(due(h) for h in q.h):
            try:vals,bar,oi=observe(s)
            except Exception as exc:error=type(exc).__name__
        for x in q.itertuples():
            eligible=bool(due(x.h))
            side=vals.get(x.rule) if eligible else 0
            reason='off_grid' if not eligible else ('missing' if side is None else ('call' if side else 'abstain'))
            rows.append(dict(trial=int(x.trial),market=s,h=int(x.h),rule=x.rule,eligible=eligible,
                side=side,status=reason,barrier=bar.get(x.h) if eligible else None,oi_sha=oi,error=error))
    assert len(rows)==16 and cut*60<=time.time()<entry*60-30
    batch=dict(day=day,cutoff=cut,entry=entry,recorded=now().isoformat(),paper_only=True,freeze=sha(payload),rows=rows)
    blob=obj(batch)
    once(path,blob)
    once(out/(day+'.sha256'),sha(blob).encode())
    print('PAPER CAPTURE',day,sha(blob),'missing',sum(x['status']=='missing' for x in rows))
capture()
