"""Phase 6 final historical CPU evaluation. No live inputs."""
import ast,io,json,hashlib,os,tempfile,zipfile,platform
from pathlib import Path
from datetime import datetime,timezone
from itertools import permutations
from collections import deque
from copy import deepcopy
import pandas as pd
import numpy as np
from scipy.special import expit
from scipy.stats import norm
from google.colab import drive,files
from threadpoolctl import threadpool_limits
assert os.environ.get('COLAB_RELEASE_TAG') and not Path('/dev/nvidia0').exists()
assert os.getenv('COLAB_GPU','0') in ('0','') and not os.getenv('TPU_NAME') and not os.getenv('COLAB_TPU_ADDR')
mount=Path('/content/drive')
if not (mount/'MyDrive').is_dir(): drive.mount(str(mount))
root=mount/'MyDrive'/'InsightAxis-Research'
read=zipfile.ZipFile(io.BytesIO(payload)).read
sha=lambda b:hashlib.sha256(b).hexdigest()
definitions=json.loads(read('definitions.json'))
for name,digest in definitions.items(): assert sha(read(name))==digest,name
reg=pd.read_csv(io.BytesIO(read('registration.csv')))
assert reg.plan_sha256.eq(sha(json.dumps(definitions,sort_keys=True).encode())).all()
assert reg.trial.tolist()==list(range(934,950))
prev=pd.read_csv(io.BytesIO(read('registry.csv')),float_precision='round_trip')
assert prev.trial.tolist()==list(range(1,934))
screen=pd.read_csv(io.BytesIO(read('screen.csv')))
assert set(zip(screen[screen.admit].market,screen[screen.admit].h))==set(zip(reg.market,reg.h))
exec(read('engine.py'))
exec(read('rules.py'))
exec(read('calendar_weights.py'))
exec(read('features3.py').decode().split('from ia_fit import BITS')[1].split('names=')[0])
def functions(src,names):
    nodes=[n for n in ast.parse(src).body if isinstance(n,ast.FunctionDef) and n.name in names]
    assert len(nodes)==len(names)
    exec(compile(ast.Module(nodes,[]),'archived','exec'),globals())
functions(read('targets.py'),['settle','pnl'])
FEE,SLIP=10.,2.
# Import only the observed-path Phase 5 direction routines, with identity ordering.
model=read('replay_source.py').decode()
exec(model[model.index('SEED ='):model.index('FAMILY =')])
exec(model[model.index('X = np.column_stack'):model.index('def fit(')])
functions(model,['fit','fresh','direction_inputs','release','rankpay','value','logits','prob','advance','calibrate','choose','policy'])
C=MODELS
assert R==1 and len(C)==9
p5c=root/'Phase5C-20261231-201527'
source_manifest=(p5c/'manifest.json').read_bytes()
assert sha(source_manifest)=='f8678797c79a9b2c8c9a5f8a889ffa77df08e222b52235719598a6dd81074756'
hashes=json.loads(source_manifest)
def archived(k):
    p=Path(cache_path or p5c)/k
    b=(p if p.exists() else p5c/k).read_bytes()
    assert sha(b)==hashes[k]
    return b
cells=json.loads(archived('InsightAxis-Phase5C-Replay.ipynb'))['cells']
functions(''.join(cells[6]['source']),['bars','hourly'])
functions(''.join(cells[8]['source']),['ratio','holm','ci','matrix','returns','placebo','score'])
assert sha(read('sources.json'))=='4e457e94a0a8f4a25058979d5f4413c2371441c88f1ec7daeb82b078c8b61480'
sources=json.loads(read('sources.json'))['sha256']
def parquet(z,k):
    b=z.read(k)
    assert sha(b)==sources[k],k
    return pd.read_parquet(io.BytesIO(b))
def grid(g,a,end,h):
    lo=int(g.index.min())
    t=np.arange(((max(a+h+60,lo+30*h+60)+h-1)//h)*h,end-h+1,h)
    if not len(t): return t,np.array([])
    c=t-lo-60
    inactive=np.r_[0,np.cumsum(g.active.to_numpy()!=1)]
    bad=np.r_[0,np.cumsum(~np.isfinite(g[['open','close']].to_numpy()).all(1))]
    ok=(inactive[c]==inactive[c-720])&(bad[c]==bad[c-30*h])
    j=c[ok,None]-np.arange(1,31)*h
    moves=g.close.to_numpy()[j+h-1]/g.open.to_numpy()[j]-1
    return t[ok],np.maximum(18.,5000*moves.std(axis=1,ddof=1))
def daily(engine,g):
    out={}
    for day,f in g.groupby(g.index//1440):
        end=int(day+1)*1440
        out[end]=engine.push(end,f.open.iloc[0],f.high.max(),f.low.min(),f.close.iloc[-1],int(f.active.eq(1).sum()))
    return out
def signals(d,u,f,book):
    t=d.t.to_numpy()
    cut=t-60
    day=cut//1440*1440
    sides=np.array([book[v] for v in day])
    assert (day<=cut).all()
    q=u.loc[cut].reset_index(drop=True)
    v=unwind(q.r,q.sd,f.x6,f.x7,f.x8,f.x13,f.x15)
    return np.column_stack([sides,v]).astype('int8')
def meet(t,h):
    return (np.searchsorted(events,t+h)>np.searchsorted(events,t)).astype(float)
def run_market(s,z2,z3):
    state={h:fresh() for h in (1440,4320)}
    engine=Daily(Structure)
    book={}
    tail=pd.DataFrame()
    for dt in pd.date_range('2019-12','2026-12',freq='MS'):
        mo=str(dt)[:7]
        a=start(str(dt));end=min(start(str(dt+pd.offsets.MonthBegin())),STOP)
        name=s+'-'+mo+'.parquet'
        today=parquet(z2,'minutes/'+name)
        g=pd.concat([tail,today])
        g=g.reindex(np.arange(int(g.index.min()),end))
        tail=g.tail(30*4320+60).copy()
        if dt.year==2019:continue
        snapshot=deepcopy(engine)
        book.update(daily(engine,g.loc[a:]))
        u=hourly(bars(g),None)
        feat=parquet(z3,'features/'+name)
        feat=feat[feat.h==1440].set_index('t')
        for h,q in state.items():
            t,b=grid(g,a,end,h)
            if not len(t):continue
            assert (np.diff(t)>=h).all() and t[0]-60>=a+h and t[-1]+h<=end
            f=feat.loc[t].reset_index()
            assert np.array_equal(f.t,t)
            np.testing.assert_array_equal(f.x26,meet(t,1440))
            f['x26']=meet(t,h)
            x,code=direction_inputs(g,t,h,f)
            d=pd.DataFrame(dict(t=t,h=h,barrier=b,market=s,month=mo,call_utc_min=t-60,deadline=t+h))
            choices=signals(d,u,f,book)
            j=len(t)//2
            cut=t[j]-60
            alter=g.copy()
            alter.loc[cut:,['open','close','high','low','active']]=[3.,8.,10.,1.,False]
            other=dict(book)
            other.update(daily(deepcopy(snapshot),alter.loc[a:]))
            earlier=f.copy()
            earlier.loc[j+1:,['x'+str(k) for k in range(31)]]=99.
            xx,cc=direction_inputs(alter,t[:j+1],h,earlier.iloc[:j+1])
            np.testing.assert_array_equal(x[:j+1],xx)
            np.testing.assert_array_equal(code[:j+1],cc)
            np.testing.assert_array_equal(choices[:j+1],signals(d.iloc[:j+1],hourly(bars(alter),None),earlier.iloc[:j+1],other))
            tt,bb=grid(alter,a,end,h)
            np.testing.assert_array_equal(tt[:j+1],t[:j+1])
            np.testing.assert_allclose(bb[:j+1],b[:j+1])
            y,tie,timeout,elapsed,ret,funding=settle(g[['open','close','active','high','low','funding']].to_numpy(float),t-int(g.index.min()),h,b)
            d=d.assign(y=y,tie=tie,timeout=timeout,elapsed=elapsed,ret=ret,funding=funding,
                       long_bp=pnl(1,ret,tie,b,funding),short_bp=pnl(-1,ret,tie,b,funding))
            p=dict(t=t,h=h,mo=mo,a=a,b=end,d=d,x=x,code=code,y=y[None,:].astype('int8'),ix=np.arange(len(t))[None,:])
            test=len(q['prior'])==3
            if test:
                controls=policy(q,p)[0]
                fake=dict(p,y=-p['y'],d=d.assign(funding=1000.,ret=-500.,tie=True,y=0))
                for k,v,v2 in zip(C,controls,policy(q,fake)[0]):
                    np.testing.assert_array_equal(v,v2)
                    d[k]=v[0]
                d[RULES]=choices
                d['volatility']='all'
                for k in RULES:d[k+'_ref']=0
                if h==1440:
                    key=next(k for k in hashes if k.startswith('predictions/'+name))
                    orig=pd.read_parquet(io.BytesIO(archived(key)))
                    orig=orig[orig.h==h].sort_values('t')
                    for k in C+['t','Unwind','y','tie','timeout','elapsed']:
                        np.testing.assert_array_equal(d[k],orig[k],err_msg=s+mo+k)
                    for k in ['long_bp','short_bp','barrier','funding']:
                        np.testing.assert_allclose(d[k],orig[k],atol=1e-7,equal_nan=True)
                panels.append(d)
            checks.append(dict(market=s,h=h,month=mo,n=len(t),test=test,feature_shock=True,embargo=True,
                               prior=','.join(v['mo'] for v in q['prior']),control_shock=test,phase5_parity=test and h==1440))
            advance(q,p)
        if dt.month==12:print('CONTROLS',s,mo,flush=True)
panels=[];checks=[]
with threadpool_limits(limits=1),zipfile.ZipFile(root/'Phase2-20261231-182819'/'Phase2-20261231-185607.zip') as z2,zipfile.ZipFile(root/'Phase3-20261231-183129'/'Phase3-20261231-185613.zip') as z3:
    for s in ['BTCUSDT','ETHUSDT']:run_market(s,z2,z3)
data=pd.concat(panels,ignore_index=True)
groups=list(data.groupby(['market','h']))
for (s,h),d in groups:
    assert (np.diff(d.t)>=h).all()
    assert len(d)==screen[(screen.market==s)&(screen.h==h)].opportunities.item()
assert len(groups)==4
print('BASELINES VERIFIED',len(data),flush=True)
def evaluate(data,groups):
    global R,B,seed,K,perms,baseline,pairs,periods,convergence,summary,nullmap
    R,B,seed,K=100000,3000,531906,949
    perms=list(permutations(range(5)))
    baseline=[];pairs=[];periods=[];convergence=[];summary=[];nullmap={}
    first,w=calendar([(int(d.t.min()//1440),int(d.t.max()//1440+1)) for _,d in groups],B,seed+1)
    gross=[]
    with threadpool_limits(limits=1):
        for (s,h),d in groups:
            d=d.reset_index(drop=True)
            score(s,h,d,RULES,placebo(d,RULES),first,w)
            for k in RULES:
                v=d[k].to_numpy()
                gross_bp=np.where(d.tie,-d.barrier,v*d.ret)
                priced=(v!=0)&np.isfinite(d.funding)
                g=gross_bp[priced]
                cost=(12+v*d.funding)[priced]
                gross.append(dict(market=s,h=h,rule=k,gross_bp=g.mean() if len(g) else np.nan,
                    cost_bp=cost.mean() if len(g) else np.nan,sd_bp=(g-cost).std(ddof=1) if len(g)>1 else np.nan))
    index=['market','h','rule']
    results=reg.drop(columns=['status','p']).merge(pd.DataFrame(summary),on=index,validate='one_to_one').merge(pd.DataFrame(gross),on=index,validate='one_to_one')
    results=results.drop(columns=[k for k in results if k.startswith('reference_') or k=='difference_bp'])
    assert len(results)==16 and len(baseline)==36 and len(pairs)==144
    np.testing.assert_allclose(results.gross_bp-results.cost_bp,results.net_bp,equal_nan=True,atol=1e-9)
    null=pd.DataFrame({str(i):nullmap[s,h,k] for i,s,h,k in results[['trial']+index].itertuples(index=False,name=None)})
    assert null.shape==(R,16) and np.isfinite(null.values).all()
    np.testing.assert_allclose(null.iloc[0],results.net_opportunity_bp,atol=1e-7)
    results['status']='tested'
    ledger=pd.concat([prev,results[reg.columns]],ignore_index=True)
    ledger['holm']=holm(ledger.p)
    results['holm']=ledger.holm.values[933:]
    results['g4']=results.holm<=.05
    gates=['g1','g2','g3','g4','g5']
    results['all_five']=results[gates].all(axis=1)
    return results,ledger,null

def export():
    results,ledger,null=evaluate(data,groups)
    stamp=datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
    out=root/('Phase6-final-'+stamp)
    out.mkdir(exist_ok=False)
    (out/'inputs.zip').write_bytes(payload)
    data.drop(columns=[k+'_ref' for k in RULES]).to_parquet(out/'predictions.parquet',index=False)
    null.to_parquet(out/'placebos.parquet',index=False)
    local=Path(tempfile.mkdtemp())
    for name,frame in [('scores',results),('registry',ledger),('periods',pd.concat(periods)),('checks',pd.DataFrame(checks)),('paired',pd.DataFrame(pairs)),('baselines',pd.DataFrame(baseline))]:
        frame.to_csv(local/(name+'.csv'),index=False)
    (local/'runtime.json').write_text(json.dumps(dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__,run=out.name,
        original_manifest=sha(source_manifest),bundle=sha(payload),seed=seed,permutations=R-1,bootstrap=B),indent=2))
    for f in local.iterdir():
        (out/f.name).write_bytes(f.read_bytes())
        assert sha(f.read_bytes())==sha((out/f.name).read_bytes())
    manifest={f.name:sha(f.read_bytes()) for f in out.iterdir()}
    assert len(manifest)==10
    (local/'manifest.json').write_text(json.dumps(manifest,indent=2,sort_keys=True))
    (out/'manifest.json').write_bytes((local/'manifest.json').read_bytes())
    archive=local.parent/(out.name+'.zip')
    with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
        for f in local.iterdir():z.write(f,f.name)
    print('FIXED COMPLETE',out.name,results.all_five.sum(),sha(archive.read_bytes()),flush=True)
    files.download(str(archive))
export()
