"""Run via the verified bundle in a hosted Colab CPU session."""
import ast, hashlib, io, json, os, platform, tempfile, zipfile
from datetime import datetime, timezone
from pathlib import Path
from itertools import permutations
import numpy as np
import pandas as pd
import scipy
from scipy.stats import norm
from threadpoolctl import threadpool_limits
from google.colab import drive, files as transfer

assert os.environ.get('COLAB_RELEASE_TAG') and not Path('/dev/nvidia0').exists()
assert os.getenv('COLAB_GPU','0') in ('0','') and not os.getenv('TPU_NAME') and not os.getenv('COLAB_TPU_ADDR')
mount=Path('/content/drive')
if not (mount/'MyDrive').is_dir():
    drive.mount(str(mount))
root=mount/'MyDrive'/'InsightAxis-Research'
source=root/'Phase5C-20261231-201527'
sha=lambda b: hashlib.sha256(b).hexdigest()
bundle=zipfile.ZipFile(io.BytesIO(payload))
read=bundle.read
exec(read('calendar_weights.py'))
manifest=(source/'manifest.json').read_bytes()
assert sha(manifest)=='f8678797c79a9b2c8c9a5f8a889ffa77df08e222b52235719598a6dd81074756'
files=json.loads(manifest)
dest=Path(tempfile.mkdtemp())
cache=Path(cache_path) if cache_path else dest
for key, digest in sorted(files.items()):
    if not (key.startswith('predictions/') or key in ('InsightAxis-Phase5C-Replay.ipynb','checks.csv','scores.csv','baselines.csv')):
        continue
    path=cache/key
    b=path.read_bytes() if path.is_file() else (source/key).read_bytes()
    assert sha(b)==digest,key
    (dest/key).parent.mkdir(parents=True,exist_ok=True)
    (dest/key).write_bytes(b)
checks=pd.read_csv(dest/'checks.csv')
assert len(checks)==574 and checks.scored.sum()==538 and checks[['shock','price_check','embargo']].all().all()
nb=json.loads((dest/'InsightAxis-Phase5C-Replay.ipynb').read_bytes())
# Reuse the original scorer and its nine-control selection without notebook I/O.
for i, names in [(6,{'decisions'}),(8,{'ratio','holm','ci','matrix','returns','placebo','readpanels','score'})]:
    for node in ast.parse(''.join(nb['cells'][i]['source'])).body:
        if isinstance(node,ast.FunctionDef) and node.name in names:
            exec(compile(ast.Module([node],[]),'Phase5C','exec'))
M=['BTCUSDT','ETHUSDT','XAUUSDT','XAGUSDT']
C=['selective','ungated','majority','up','previous','momentum4','logit','down','cash']
keys=['t','h','call_utc_min']+[f'x{i}' for i in range(6,16)]
stop=int(pd.Timestamp('2026-12-31',tz='UTC').timestamp()/60)
R,B,seed,K=100000,3000,531906,933
perms=list(permutations(range(5)))
prev=pd.read_csv(io.BytesIO(read('registry.csv')),float_precision='round_trip')
reg=pd.read_csv(io.BytesIO(read('registration.csv')))
assert prev.trial.tolist()==list(range(1,856)) and reg.trial.tolist()==list(range(856,934))
assert reg.plan_sha256.eq(sha(read('PLAN.md'))).all() and reg.shuffles.eq(R-1).all()
old=pd.read_csv(dest/'scores.csv',float_precision='round_trip')
index=['market','h','rule']
assert reg[index].equals(old[index]) and reg.original_trial.tolist()==old.trial.tolist()
np.testing.assert_allclose(prev.p.iloc[150:228],old.p,rtol=0,atol=1e-14)
stamp=datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
out=root/('Phase6-sensitivity-'+stamp)
out.mkdir(exist_ok=False)
(out/'inputs.zip').write_bytes(payload)
assert sha((out/'inputs.zip').read_bytes())==sha(payload)
local=Path(tempfile.mkdtemp())
def save(k,frame):
    frame.to_csv(local/(k+'.csv'),index=False)
save('registration',reg)
save('checks',checks)
data=readpanels()
rules=reg.rule.unique().tolist()
single=rules[:-1]
assert rules[-1]=='Divergence'
spans=[]
for (s,h),q in data.groupby(['market','h']):
    t=np.sort(q.t.to_numpy())
    assert (np.diff(t)>=h).all() and (q.deadline==q.t+h).all()
    spans.append((s,h,int(t[0]//1440),int(t[-1]//1440+1)))
    # Recompute archived signals from decision-time inputs alone.
    u=q[['r','sd','drift','eff','z','ratio','breakout','vol']+(['spread','spread_sd'] if s=='ETHUSDT' else [])].copy()
    u.index=q.call_utc_min
    actual=decisions(q[keys],u,s)
    for rule in rules if s=='ETHUSDT' else single:
        for col in [rule,rule+'_ref']:
            np.testing.assert_array_equal(actual[col],q[col])
    assert not ((q.x15!=1)&(q.Unwind!=0)).any()
first,w=calendar([x[2:] for x in spans],B,seed+1)
span_table=pd.DataFrame(spans,columns=['market','h','start_day','exclusive_end_day'])
span_table['days']=span_table.exclusive_end_day-span_table.start_day
save('spans',span_table)
print('ALIGNED',len(data),len(spans),'series',flush=True)
baseline=[];pairs=[];periods=[];convergence=[];summary=[];nullmap={}
with threadpool_limits(limits=1):
    for h in [60,240,1440]:
        allh=data[data.h==h]
        pooled=np.zeros((R,len(single)))
        for s in M:
            ks=rules if s=='ETHUSDT' else single
            d=allh[allh.market==s].sort_values('t').reset_index(drop=True)
            totals=placebo(d,ks)
            pooled+=totals[:,:len(single)]
            score(s,h,d,ks,totals,first,w)
        score('Pooled',h,allh.reset_index(drop=True),single,pooled,first,w)
        print('SENSITIVITY scored',h,flush=True)
results=reg.drop(columns=['p','status']).merge(pd.DataFrame(summary),on=index,validate='one_to_one')
assert len(results)==78 and len(pairs)==702 and len(baseline)==135
base=pd.DataFrame(baseline)
pd.testing.assert_frame_equal(base,pd.read_csv(dest/'baselines.csv'),check_dtype=False,atol=1e-9,rtol=1e-12)
for k in ['n','calls','priced','missing','coverage','accuracy','net_bp','net_opportunity_bp','weeks','positive','months']:
    np.testing.assert_allclose(results[k],old[k],equal_nan=True,atol=1e-10,rtol=1e-12)
null=pd.DataFrame({str(i):nullmap[s,h,k] for i,s,h,k in results[['trial']+index].itertuples(index=False,name=None)})
assert null.shape==(R,78) and np.isfinite(null.values).all()
np.testing.assert_allclose(null.iloc[0],results.net_opportunity_bp,atol=1e-7)
prefix=(1+(null.iloc[1:5000]>=null.iloc[0]-1e-10).sum().values)/5000
np.testing.assert_allclose(np.where(results.priced>0,prefix,1),old.p,atol=1e-14,rtol=0)
results['status']='tested'
ledger=pd.concat([prev,results[reg.columns]],ignore_index=True)
ledger['holm']=holm(ledger.p)
results['holm']=ledger.holm.values[855:]
results['g4']=results.holm<=.05
gates=['g1','g2','g3','g4','g5','all_five']
results['all_five']=results[gates[:-1]].all(axis=1)
changes=['calls','priced','net_bp','lo','hi','margin_lo','margin_hi','matched_lo','matched_hi','required_observed','required_1bp','p','holm']+gates
delta=old[['trial']+index+changes].merge(results[['trial']+index+changes],on=index,suffixes=('_original','_sensitivity'))
for name,frame in [('scores',results),('registry',ledger),('comparison',delta),('periods',pd.concat(periods)),('paired_comparisons',pd.DataFrame(pairs)),('baselines',base),('convergence',pd.DataFrame(convergence))]:
    save(name,frame)
null.to_parquet(out/'placebos.parquet',index=False,compression='zstd')
(local/'runtime.json').write_text(json.dumps(dict(run=out.name,python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__,scipy=scipy.__version__,source=sha(manifest),bundle=sha(payload),draws=B,shuffles=R-1,seed=seed,original_prefix_verified=True),indent=2))
for f in local.iterdir():
    (out/f.name).write_bytes(f.read_bytes())
    assert sha((out/f.name).read_bytes())==sha(f.read_bytes())
manifest={f.name:sha(f.read_bytes()) for f in out.iterdir()}
assert len(manifest)==len(list(local.iterdir()))+2
(local/'manifest.json').write_text(json.dumps(manifest,indent=2,sort_keys=True))
(out/'manifest.json').write_bytes((local/'manifest.json').read_bytes())
archive=local.parent/(out.name+'.zip')
with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
    for f in local.iterdir():
        z.write(f,f.name)
print('SENSITIVITY COMPLETE',out.name,results[gates].sum().to_dict(),sha(archive.read_bytes()),flush=True)
transfer.download(str(archive))
