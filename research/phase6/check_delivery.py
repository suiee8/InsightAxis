"""Check release hashes, archives embedded in notebooks, and app evidence."""
import base64,csv,hashlib,io,json,zipfile
from pathlib import Path

p=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
for m in ['manifest.json','forward/manifest.json','release.json']:
    path=p/m
    for key,digest in json.loads(path.read_bytes()).items():
        assert sha((path.parent/key).read_bytes())==digest,key
for name,book,manifest in [('sensitivity','Sensitivity','results/manifest.json'),('screen','screen','manifest.json'),('fixed','fixed','results/manifest.json'),('forward','forward',None)]:
    folder=p/name
    src=''.join(json.loads((folder/(book+'.ipynb')).read_bytes())['cells'][0]['source'])
    payload=base64.b64decode(src.split("b64decode('")[1].split("'")[0])
    assert sha(payload) in src
    if manifest:
        hashes=json.loads((folder/manifest).read_bytes())
        assert sha(payload)==hashes['inputs.zip']
        for key,digest in hashes.items():
            if key.endswith(('.csv','.json')):
                assert sha(((folder/manifest).parent/key).read_bytes())==digest
    with zipfile.ZipFile(io.BytesIO(payload)) as z:
        assert z.read(name+'.py')==(folder/(name+'.py')).read_bytes()
        assert z.read('PLAN.md')==(folder/'PLAN.md').read_bytes()
web=json.loads((p.parents[1]/'apps/web/src/lib/phase6.json').read_bytes())
with (p/'fixed/results/scores.csv').open() as f:rows=list(csv.DictReader(f))
assert len(web)==len(rows)==16
for a,r in zip(web,rows):
    assert (a['market'],a['days'],a['rule'],a['priced'])==(r['market'][:3],int(r['h'])//1440,r['rule'],int(r['priced']))
    assert a['gates']==sum(r['g'+str(i)]=='True' for i in range(1,6))
    for k,v in [('net','net_bp'),('coverage','coverage'),('lo','lo'),('hi','hi')]:
        assert a[k]==(float(r[v]) if r[v] else None)
print('Verified release, embedded inputs, local receipts and 16 web evidence rows.')
