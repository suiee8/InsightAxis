from pathlib import Path
import json, hashlib, io, zipfile, base64

eng = Path("../stageB/engine.py").read_text()
core = Path("../stageA/stage.py").read_text().split("def scaled")[0]
src = "\n".join(
    [eng, core, Path("signals.py").read_text(), Path("study.py").read_text()]
)
src = "\n".join(
    l
    for l in src.splitlines()
    if not l.startswith(("from engine import", "from signals import"))
)
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(Path("local").glob("*.npz")) + [
        Path("local/input.parquet"),
        Path("registered.csv"),
        Path("PLAN.md"),
    ]:
        z.write(f, f.name)
data = buf.getvalue()
cells = []


def cell(v, form=False):
    key = "stageC" + str(len(cells))
    compile(v, "cell", "exec")
    cells.append(
        dict(
            cell_type="code",
            execution_count=None,
            outputs=[],
            metadata=dict(id=key, cellView="form") if form else dict(id=key),
            id=key,
            source=v.splitlines(True),
        )
    )


cell(
    """# @title InsightAxis Stage C | Registered run 844 to 855. Run once only.
import os,base64,io,tempfile,platform
from google.colab import files
assert not os.environ.get('COLAB_TPU_ADDR') and os.environ.get('COLAB_GPU','0') in ('0','')
assert not globals().get('begun',False), 'New registration required for a rerun'
payload=[]
"""
    + src,
    True,
)
raw = base64.b64encode(data).decode()
for start in range(0, len(raw), 220000):
    chunk = raw[start : start + 220000]
    cell(
        "# @title Verified historical inputs "
        + str(len(cells))
        + '\npayload.append("""'
        + "\n".join(chunk[i : i + 512] for i in range(0, len(chunk), 512))
        + '""")',
        True,
    )
cell(
    "DIGEST="
    + repr(hashlib.sha256(data).hexdigest())
    + "\nSOURCE="
    + repr(hashlib.sha256(src.encode()).hexdigest())
    + """
assert not globals().get('begun',False)
os.chdir(tempfile.mkdtemp())
data=base64.b64decode(''.join(payload))
assert hashlib.sha256(data).hexdigest()==DIGEST
with zipfile.ZipFile(io.BytesIO(data)) as z:
 for k in z.namelist():
  assert Path(k).name==k
  Path(k).write_bytes(z.read(k))
assert hashlib.sha256(Path('PLAN.md').read_bytes()).hexdigest()==pd.read_csv('registered.csv').plan_sha256.iloc[-1]
begun=True
with threadpool_limits(limits=1):run()
"""
)
cell("""Path('runtime.json').write_text(json.dumps(dict(environment='Colab CPU',python=platform.python_version(),pandas=pd.__version__,numpy=np.__version__,inputs=DIGEST,source=SOURCE)))
with zipfile.ZipFile('InsightAxis-StageC-results.zip','w',zipfile.ZIP_DEFLATED) as z:
 for k in ['scores.csv','events.csv','periods.csv','monthly.csv','baselines.csv','registry.csv','runtime.json']:z.write(k)
files.download('InsightAxis-StageC-results.zip')
""")
Path("InsightAxis-StageC.ipynb").write_text(
    json.dumps(
        dict(
            nbformat=4,
            nbformat_minor=5,
            metadata=dict(
                kernelspec=dict(name="python3", display_name="Python 3"),
                colab=dict(name="InsightAxis-StageC.ipynb"),
            ),
            cells=cells,
        )
    )
)
print(len(raw), len(cells))
