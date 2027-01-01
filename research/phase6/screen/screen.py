import os, io, json, hashlib, zipfile, tempfile
from datetime import datetime, timezone
from pathlib import Path
import pandas as pd
import numpy as np
from scipy.stats import norm
from google.colab import drive,files
assert os.environ.get('COLAB_RELEASE_TAG') and not Path('/dev/nvidia0').exists()
assert os.getenv('COLAB_GPU','0') in ('0','') and not os.getenv('TPU_NAME') and not os.getenv('COLAB_TPU_ADDR')
mount=Path('/content/drive')
if not (mount/'MyDrive').is_dir():
    drive.mount(str(mount))
root=mount/'MyDrive'/'InsightAxis-Research'
bundle=zipfile.ZipFile(io.BytesIO(payload))
sha=lambda b:hashlib.sha256(b).hexdigest()
src=bundle.read('sources.json')
assert sha(src)=='4e457e94a0a8f4a25058979d5f4413c2371441c88f1ec7daeb82b078c8b61480'
hashes=json.loads(src)['sha256']
p2=root/'Phase2-20261231-182819'/'Phase2-20261231-185607.zip'
p5c=root/'Phase5C-20261231-201527'
m=(p5c/'manifest.json').read_bytes()
assert sha(m)=='f8678797c79a9b2c8c9a5f8a889ffa77df08e222b52235719598a6dd81074756'
grid={}
for key,digest in json.loads(m).items():
    if key.startswith('predictions/'):
        cached=Path(cache_path or p5c)/key
        b=(cached if cached.exists() else p5c/key).read_bytes()
        assert sha(b)==digest
        q=pd.read_parquet(io.BytesIO(b),columns=['market','month','h','t','barrier'])
        for k,d in q.groupby(['market','month','h']):
            grid[k]=d.sort_values('t')
assert len(grid)==538
def minute(x):
    return int(pd.Timestamp(x,tz='UTC').timestamp()//60)
def barrier(g,t,h):
    cut=t-60-int(g.index.min())
    assert cut.min()>=30*h
    x=g[['open','close','active']].to_numpy(float)[:cut.max()]
    inactive=np.r_[0,np.cumsum(x[:,2]!=1)]
    bad=np.r_[0,np.cumsum(~np.isfinite(x[:,:2]).all(axis=1))]
    valid=(inactive[cut]==inactive[cut-720])&(bad[cut]==bad[cut-30*h])
    start=cut[:,None]-np.arange(1,31)*h
    changes=x[start+h-1,1]/x[start,0]-1
    return valid,np.maximum(18.,5000*changes.std(axis=1,ddof=1))
rows=[];folds=[]
factor=norm.ppf(1-.025/949)+norm.ppf(.8)
with zipfile.ZipFile(p2) as z:
    for s in ('BTCUSDT','ETHUSDT','XAUUSDT','XAGUSDT'):
        hist={h:[] for h in (60,240,1440,4320)}
        tail=pd.DataFrame()
        for dt in pd.date_range('2026-01' if s.startswith('XA') else '2019-12','2026-12',freq='MS'):
            mo=str(dt)[:7]
            key=f'minutes/{s}-{mo}.parquet'
            b=z.read(key)
            assert sha(b)==hashes[key]
            today=pd.read_parquet(io.BytesIO(b),columns=['open','close','active'])
            a=minute(str(dt));end=min(minute(str(dt+pd.offsets.MonthBegin())),minute('2026-12-31'))
            g=pd.concat([tail,today])
            assert g.index.is_unique and g.index.is_monotonic_increasing
            g=g.reindex(np.arange(int(g.index.min()),end))
            tail=g.tail(30*4320+60).copy()
            if dt.year==2019: continue
            for h,parts in hist.items():
                start=max(a+60+h,int(g.index.min())+30*h+60)
                t=np.arange(((start+h-1)//h)*h,end-h+1,h)
                if not len(t): continue
                ok,bar=barrier(g,t,h)
                t,bar=t[ok],bar[ok]
                if not len(t): continue
                j=len(t)//2
                shock=g.copy()
                shock.loc[t[j]-60:,:]=0
                ok2,b2=barrier(shock,t[:j+1],h)
                assert ok2.all()
                np.testing.assert_allclose(b2,bar[:j+1])
                assert (np.diff(t)>=h).all() and t[-1]+h<=end
                if parts: assert parts[-1][0][-1]+2*h<=t[0]-60
                if len(parts)>=3 and h!=4320:
                    d=grid.pop((s,mo,h))
                    np.testing.assert_array_equal(t,d.t)
                    np.testing.assert_allclose(bar,d.barrier,atol=1e-7)
                folds.append(dict(market=s,month=mo,h=h,n=len(t),test=len(parts)>=3,shock=True,embargo=True))
                parts.append((t,bar))
        for h,parts in hist.items():
            t,bar=[np.concatenate(x) for x in zip(*parts[3:])]
            first,last=pd.to_datetime(t[[0,-1]],unit='m',utc=True)
            weeks=len(np.unique((t//1440+3)//7))
            median=np.median(bar)
            be=.5+6/median
            rms=np.sqrt(np.mean(bar**2))
            rows.append(dict(market=s,h=h,first=first,last=last,median_bp=median,break_even=be,
                opportunities=len(t),weeks=weeks,rms_bp=rms,mde_bp=factor*rms/np.sqrt(weeks),
                mde_52_weeks_bp=factor*rms/np.sqrt(52),admit=last>=first+pd.DateOffset(years=2) and be<=.55))
        print('SCREEN checked',s,flush=True)
assert not grid and len(rows)==16
out=root/('Phase6-screen-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f'))
out.mkdir(exist_ok=False)
pd.DataFrame(rows).to_csv(out/'screen.csv',index=False)
pd.DataFrame(folds).to_csv(out/'folds.csv',index=False)
(out/'inputs.zip').write_bytes(payload)
(out/'manifest.json').write_text(json.dumps({k:sha((out/k).read_bytes()) for k in ['screen.csv','folds.csv','inputs.zip']},indent=2))
archive=Path(tempfile.mkdtemp())/(out.name+'.zip')
with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
    for k in ['screen.csv','folds.csv','manifest.json']:
        z.write(out/k,k)
print('SCREEN COMPLETE',out.name,sha(archive.read_bytes()))
files.download(str(archive))
