from pathlib import Path
import csv, hashlib, zipfile, json, tempfile

here = Path(__file__).resolve().parent
research = here.parents[1]
plan = hashlib.sha256((here/'PLAN.md').read_bytes()).hexdigest()
original = research/'phase5c'
with (original/'hypothesis_registry.csv').open() as f:
    rows = list(csv.DictReader(f))[150:]
assert len(rows) == 78
with (here/'registration.csv').open('x', newline='') as f:
    w = csv.writer(f,lineterminator='\n')
    w.writerow('trial phase market h lead rule p status scenario plan_sha256 shuffles original_trial'.split())
    for i,r in enumerate(rows,856):
        w.writerow([i,'6S',r['market'],r['h'],60,r['rule'],1,'registered','sensitivity',plan,99999,r['trial']])
