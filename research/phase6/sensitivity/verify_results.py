"""Verify the small Colab receipt against the frozen bundle and original registry."""
import csv, hashlib, json, zipfile, sys
from pathlib import Path

here=Path(__file__).resolve().parent
folder=here/'results'
sha=lambda b:hashlib.sha256(b).hexdigest()
if len(sys.argv)>1:
    source=Path(sys.argv[1])
    assert sha(source.read_bytes())=='6352ea8767df60146a599ccb2fd9e98e75a78626183e0cb3e3b4a85d878c4228'
    folder.mkdir(exist_ok=False)
    with zipfile.ZipFile(source) as z:
        for name in z.namelist():
            assert Path(name).name==name
            (folder/name).write_bytes(z.read(name))
m=json.loads((folder/'manifest.json').read_bytes())
for key,digest in m.items():
    if key not in ('inputs.zip','placebos.parquet'):
        assert sha((folder/key).read_bytes())==digest,key
assert m['inputs.zip']=='120248541cf6a96af547d0e4d61f06a6e43c45f18f64fe596d99b29c42a97860'
def rows(path):
    with path.open() as f:
        return list(csv.DictReader(f))
ledger=rows(folder/'registry.csv')
old=rows(here.parents[1]/'stageC/registry.csv')
assert [int(r['trial']) for r in ledger]==list(range(1,934))
assert all(x['status']==y['status'] and float(x['p'])==float(y['p']) for x,y in zip(old,ledger))
adjusted=0
for i,r in enumerate(sorted(ledger,key=lambda r:float(r['p']))):
    adjusted=min(1,max(adjusted,(933-i)*float(r['p'])))
    assert abs(adjusted-float(r['holm']))<1e-12
d=rows(folder/'comparison.csv')
assert len(d)==78 and len(rows(folder/'paired_comparisons.csv'))==702
for k in ['calls','priced','net_bp','lo','hi','p','holm','g1','g2','g3','g4','g5','all_five']:
    print(k,'changed', sum(r[k+'_original']!=r[k+'_sensitivity'] for r in d))
scores=rows(folder/'scores.csv')
print('lowest p',min((float(r['p']),r['market'],r['rule'],r['h']) for r in scores))
print('negative, positive, unpriced',sum(float(r['net_bp'] or 0)<0 for r in scores),sum(float(r['net_bp'] or 0)>0 for r in scores),sum(r['priced']=='0' for r in scores))
for r in scores:
    if r['g3']=='True':
        print('g3',*[r[k] for k in ['market','h','rule','net_bp','lo','hi','weeks','required_observed']])
