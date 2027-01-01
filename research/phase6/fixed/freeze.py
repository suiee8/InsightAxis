from pathlib import Path
import hashlib,csv,json,sys
from itertools import product
from rules import RULES
p=Path(__file__).resolve().parent
paths=[p/'PLAN.md',p/'rules.py',p.parents[1]/'stageB/engine.py',p.parent/'sensitivity/calendar_weights.py',p.parents[1]/'phase5/replay_source.py',p.parents[1]/'phase2/targets.py',p.parents[1]/'phase3/features3.py',p.parent/'sensitivity/results/registry.csv',p.parent/'screen/screen.csv']
hashes={f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in paths}
assert len(hashes)==len(paths)
digest=hashlib.sha256(json.dumps(hashes,sort_keys=True).encode()).hexdigest()
if 'check' in sys.argv:
    assert json.loads((p/'definitions.json').read_bytes())==hashes
else:
    with (p/'definitions.json').open('x') as f:json.dump(hashes,f,indent=2)
    with (p/'registration.csv').open('x',newline='') as f:
        w=csv.writer(f,lineterminator='\n')
        w.writerow('trial phase market h lead rule p status scenario plan_sha256 shuffles'.split())
        for i,(s,h,k) in enumerate(product(['BTCUSDT','ETHUSDT'],[1440,4320],RULES),934):
            w.writerow([i,'6',s,h,60,k,1,'registered','final',digest,99999])
print(digest)
