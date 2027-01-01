from pathlib import Path
import zipfile, hashlib, json, base64, textwrap, io

src = (
    Path("engine.py").read_text()
    + "\n"
    + Path("checks.py").read_text().replace("from engine import *", "")
)
raw = Path("local/bars.csv").read_bytes()
import zlib

quoted = "\n".join(textwrap.wrap(base64.b64encode(zlib.compress(raw, 9)).decode(), 512))
payload = (
    '# @title Historical input snapshot (compressed)\npayload="""' + quoted + '"""'
)
run = """import base64,zlib,os,tempfile,zipfile,json,hashlib,platform
from pathlib import Path
from google.colab import files
assert not os.environ.get('COLAB_TPU_ADDR') and os.environ.get('COLAB_GPU','0') in ('0','')
os.chdir(tempfile.mkdtemp())
raw=zlib.decompress(base64.b64decode(payload))
assert hashlib.sha256(raw).hexdigest()==DIGEST
Path('bars.csv').write_bytes(raw)
audit()
Path('runtime.json').write_text(json.dumps(dict(environment='Colab CPU',python=platform.python_version(),pandas=pd.__version__,numpy=np.__version__,inputs=DIGEST,source=SOURCE)))
with zipfile.ZipFile('InsightAxis-StageB-results.zip','w',zipfile.ZIP_DEFLATED) as z:
 for k in ['coverage.csv','confirmed.csv','states.csv','runtime.json']:z.write(k)
files.download('InsightAxis-StageB-results.zip')
"""
run = (
    "DIGEST="
    + repr(hashlib.sha256(raw).hexdigest())
    + "\nSOURCE="
    + repr(hashlib.sha256(src.encode()).hexdigest())
    + "\n"
    + run
)
cells = [
    dict(
        cell_type="markdown",
        metadata={"id": "stageB0"},
        id="stageB0",
        source=[
            "# InsightAxis | Stage B\n",
            "Historical engineering checks only. Run all on free CPU. No Drive mount, forward sample or trade scoring.",
        ],
    )
]
for i, v in enumerate([src, payload, run], 1):
    compile(v, "cell", "exec")
    key = f"stageB{i}"
    cells.append(
        dict(
            cell_type="code",
            execution_count=None,
            outputs=[],
            metadata=dict(id=key, cellView="form") if i == 2 else dict(id=key),
            id=key,
            source=v.splitlines(True),
        )
    )
Path("InsightAxis-StageB.ipynb").write_text(
    json.dumps(
        dict(
            nbformat=4,
            nbformat_minor=5,
            metadata=dict(
                kernelspec=dict(name="python3", display_name="Python 3"),
                colab=dict(name="InsightAxis-StageB.ipynb"),
            ),
            cells=cells,
        )
    )
)
print(len(payload))
