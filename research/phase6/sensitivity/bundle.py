from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo
import hashlib, tempfile
p=Path(__file__).resolve().parent
path=Path(tempfile.gettempdir())/'phase6-sensitivity-input.zip'
with ZipFile(path,'w') as z:
    for f in [p/n for n in ('sensitivity.py','calendar_weights.py','registration.csv','PLAN.md')]+[p.parents[1]/'stageC/registry.csv']:
        z.writestr(ZipInfo(f.name),f.read_bytes(),compress_type=ZIP_DEFLATED)
print(path,hashlib.sha256(path.read_bytes()).hexdigest())
