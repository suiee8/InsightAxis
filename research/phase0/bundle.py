"""Package a self-contained CPU notebook with only the fixed audit inputs."""
import ast, base64, hashlib, json, lzma
from prepare import BASE, OUT, S

cells = []


def cell(kind, text, name):
    item = dict(cell_type=kind,metadata={"id":name},source=text.strip().splitlines(True),id=name)
    if kind=="code":
        item.update(execution_count=None,outputs=[])
    cells.append(item)


def subset(file, names, header):
    src = (S/file).read_text()
    funcs = [ast.get_source_segment(src,node) for node in ast.parse(src).body
             if isinstance(node,ast.FunctionDef) and node.name in names]
    assert len(funcs)==len(names)
    return header+"\n\n"+"\n\n".join(funcs)+"\n"


cell("markdown","""# InsightAxis · Phase 0
**Historical audit only · Binance USD-M · 60-minute lead and horizon**

Run all cells in a fresh free Colab CPU session. No credentials, Drive mount, model files or network fetches are needed. The packaged inputs are monthly Parquet reductions from Jan 1 to Dec 29, 2026. Rebuild them from verified minute archives with prepare.py in the research folder. All periods were previously inspected.

Compare the original retrospective screen, the same fit scored at call-time eligibility, and training plus scoring with call-time eligibility. This uses the original fixed ridge equations solely to isolate the screen. No method or threshold is selected here. The notebook stops before Phase 1.""","intro")
cell("code",'''import os, tempfile, sys, base64, lzma, hashlib, subprocess
from pathlib import Path
os.environ.update(OPENBLAS_NUM_THREADS="1",OMP_NUM_THREADS="1",MKL_NUM_THREADS="1")
root = Path(tempfile.mkdtemp(prefix="phase0-"))
(root/"inputs").mkdir()
def restore(name, expected, payload):
    data = lzma.decompress(base64.b64decode(payload))
    assert hashlib.sha256(data).hexdigest()==expected
    (root/name).write_bytes(data)
print("Private working folder",root)''',"setup")
files = {f:(BASE/f).read_text() for f in ("audit.py","test_phase0.py","boundary.py")}
files.update({f:(S/f).read_text() for f in ("candles.py","signals.py","factors.py")})
files["model.py"] = subset("model.py",("flat_bins","prior"),
    "import numpy as np\nfrom signals import PRICE, SCALE\nP=len(PRICE)")
files["fit.py"] = subset("fit.py",("solve",),"import numpy as np")
for name,src in files.items():
    cell("code",f'(root/"{name}").write_text(r\'\'\'{src}\'\'\', encoding="utf-8")',name.replace(".","_"))
ledger = (BASE/"verification/experiments.csv").read_text()
cell("code",f"""(root/"results").mkdir(exist_ok=True)
log = root/"results/experiments.csv"
if not log.exists():
    log.write_text({ledger!r},encoding="utf-8")""","ledger")
cell("markdown","""### Restore monthly inputs
Each section below is compressed data with a SHA-256 check. Hour rows retain the encoded point-in-time features and separate labels. Monthly products are for training only. Archived calls are verification targets only.""","inputs")
for month in range(1,13):
    lines = []
    for kind in ["hour"]+(["stats"] if month<12 else [])+(["export"] if month>=6 else []):
        f = OUT/f"2026-{month:02}-{kind}.parquet"
        data = f.read_bytes()
        h = hashlib.sha256(data).hexdigest()
        encoded = base64.b64encode(lzma.compress(data,preset=3)).decode()
        parts = "\n".join(repr(encoded[i:i+2048]) for i in range(0,len(encoded),2048))
        lines.append(f"restore('inputs/{f.name}','{h}',(\n{parts}\n))")
    cell("code","\n".join(lines),f"month{month}")
    cells[-1]["metadata"]["cellView"]="form"
    cells[-1]["source"].insert(0,f"#@title Restore 2026-{month:02}\n")
cell("markdown","""### Guardrails and replay
Every old decision and label must match. The latest training close must precede the scored windows. Test mutations cover the gap, target, peer inputs and scaling. The output directory includes monthly calls, the coverage audit, scores and the cumulative experiment log.""","checks")
cell("code",'''def execute(file):
    p = subprocess.run([sys.executable,"-B",file],cwd=root,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    print(p.stdout)
    p.check_returncode()
execute("test_phase0.py")''',"tests")
cell("code",'''execute("audit.py")''',"replay")
cell("code",'''import pandas as pd, zipfile
results = root/"results"
scores = pd.read_csv(results/"scores.csv")
display(scores.query("period == 'Nov-Dec' and policy in ['archive','rescore','corrected'] and model in ['rolling','hourly','non_up']").pivot(index=["market","model"],columns="policy",values=["n","accuracy"]))
display(pd.read_csv(results/"folds.csv"))
export = root/"InsightAxis-Phase0-Results.zip"
with zipfile.ZipFile(export,"w",zipfile.ZIP_DEFLATED) as z:
    for f in sorted(results.iterdir()):
        z.write(f,f.name)
print("Phase 0 only. Stop for approval.",hashlib.sha256(export.read_bytes()).hexdigest())
try:
    from google.colab import files
except ImportError:
    print(export)
else:
    files.download(str(export))''',"report")
nb = dict(nbformat=4,nbformat_minor=5,metadata=dict(kernelspec=dict(name="python3",language="python",display_name="Python 3"),
    colab=dict(name="InsightAxis-Phase0.ipynb",provenance=[])),cells=cells)
(BASE/"InsightAxis-Phase0.ipynb").write_text(json.dumps(nb,ensure_ascii=True,indent=1)+"\n")
