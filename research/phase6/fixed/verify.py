from pathlib import Path
import csv,hashlib,json,zipfile,sys
p=Path(__file__).resolve().parent
out=p/'results'
if 'import' in sys.argv:
    a=Path.home()/'Downloads/Phase6-final-20270101-150929-464708.zip'
    assert hashlib.sha256(a.read_bytes()).hexdigest()=='9a039a38e985282fc07ae7ab9b5bb9a74b5f4ae86a76a4d1b26521dcaa783043'
    out.mkdir(exist_ok=False)
    with zipfile.ZipFile(a) as z:
        for k in z.namelist():
            assert Path(k).name==k
            (out/k).write_bytes(z.read(k))
m=json.loads((out/'manifest.json').read_bytes())
for k,h in m.items():
    if k not in ['placebos.parquet','predictions.parquet','inputs.zip']:
        assert hashlib.sha256((out/k).read_bytes()).hexdigest()==h
def rows(k):
    with (out/(k+'.csv')).open() as f:return list(csv.DictReader(f))
ledger=rows('registry')
assert [int(r['trial']) for r in ledger]==list(range(1,950))
a=0
for i,r in enumerate(sorted(ledger,key=lambda r:float(r['p']))):
    a=min(1,max(a,(949-i)*float(r['p'])))
    assert abs(a-float(r['holm']))<1e-12
scores=rows('scores')
assert len(scores)==16 and len(rows('paired'))==144 and len(rows('baselines'))==36
print('folds',len(rows('checks')),sum(x['test']=='True' for x in rows('checks')))
for r in scores:
    print(*[r[k] for k in ['trial','market','h','rule','calls','priced']],*[round(float(r[k]),4) if r[k] else '-' for k in ['net_bp','lo','hi','p','holm']],*[r['g'+str(i)][0] for i in range(1,6)])
