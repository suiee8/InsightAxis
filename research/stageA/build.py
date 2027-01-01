from pathlib import Path
import base64, io, json, zipfile, hashlib

pack = io.BytesIO()
with zipfile.ZipFile(pack, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in ["metrics.csv", "conflicts.csv", "local/grid.csv", "local/bars.csv"]:
        z.write(f, Path(f).name)
raw = pack.getvalue()
code = Path("stage.py").read_text()
run = """import base64,io,os,tempfile,platform
from google.colab import files
assert not os.environ.get('COLAB_TPU_ADDR') and os.environ.get('COLAB_GPU','0') in ('0','')
work=Path(tempfile.mkdtemp())
os.chdir(work)
data=base64.b64decode(payload)
assert hashlib.sha256(data).hexdigest()==DIGEST
with zipfile.ZipFile(io.BytesIO(data)) as z:
 for k in ['metrics.csv','conflicts.csv','grid.csv','bars.csv']:
  Path(k).write_bytes(z.read(k))
audit()
Path('runtime.json').write_text(json.dumps(dict(environment='Colab CPU',python=platform.python_version(),pandas=pd.__version__,numpy=np.__version__,inputs=DIGEST,source=SOURCE)))
with zipfile.ZipFile('InsightAxis-StageA-results.zip','w',zipfile.ZIP_DEFLATED) as z:
 for k in ['monthly.csv','annual.csv','daily.csv','hourly.csv','parity.csv','runtime.json']:z.write(k)
files.download('InsightAxis-StageA-results.zip')
"""
cells = [
    dict(
        cell_type="markdown",
        metadata={},
        source=[
            "# InsightAxis | Stage A\n",
            "CPU only. No Drive mount. Embedded historical inputs through 30 December 2026. Runs engineering checks only. Outputs one archive.",
        ],
    )
]
for v in [
    code,
    "DIGEST="
    + repr(hashlib.sha256(raw).hexdigest())
    + "\nSOURCE="
    + repr(hashlib.sha256(code.encode()).hexdigest())
    + "\npayload="
    + repr(base64.b64encode(raw).decode()),
    run,
]:
    compile(v, "cell", "exec")
    cells.append(
        dict(
            cell_type="code",
            execution_count=None,
            outputs=[],
            metadata={"collapsed": True},
            source=v.splitlines(True),
        )
    )
for i, c in enumerate(cells):
    c["id"] = f"stageA{i}"
    c["metadata"]["id"] = c["id"]
Path("InsightAxis-StageA.ipynb").write_text(
    json.dumps(
        dict(
            nbformat=4,
            nbformat_minor=5,
            metadata=dict(
                kernelspec=dict(name="python3", display_name="Python 3"),
                colab=dict(name="InsightAxis-StageA.ipynb"),
            ),
            cells=cells,
        )
    )
)
print(len(raw), hashlib.sha256(raw).hexdigest())
