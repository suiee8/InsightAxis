"""Package source only. Does not import the study, access data or contact a service."""
import json
from pathlib import Path
from hashlib import sha256

HERE = Path(__file__).resolve().parent
cells = []


def cell(kind, code):
    d = dict(cell_type=kind,metadata={"id":sha256(code.encode()).hexdigest()[:12]},
             source=code.strip().splitlines(keepends=True))
    if kind=="code":
        d.update(execution_count=None, outputs=[])
    cells.append(d)


cell("markdown","""# InsightAxis  ·  Phase 1
**Monthly validation of one-hour direction calls**  |  Binance USD-M  |  60-minute lead

Use a fresh free hosted CPU. Run all cells in order. This notebook retrieves public history directly into Colab. It does not load a project, a live model, or any evaluation exports. December 30, 2026 UTC is the final permitted day. All history is exploratory.

The monthly Parquet files stay under `/content/InsightAxis-Phase1/monthly` on the hosted VM. If Google Drive has been connected via the Files sidebar, a new timestamped folder under My Drive also receives a verified cloud copy. A runtime without Drive is ephemeral. The only browser download is an allowlist of aggregate reports and source receipts. No prices, labels, training rows, fitted models or individual predictions are downloaded.""")
cell("markdown","""**Phase 1 result · No model passed.** The final comparison includes the December 31, 2019 daily files for BTC and ETH. Use the second score table, after “Updated archive”. The earlier run is retained for the audit.

Across 136,915 hourly calls, the research model scored **52.15%** versus **52.16%** for hourly logistic. It averaged **−11.47 bp per priced call** (95% interval −11.86 to −11.08), with zero profitable months out of 83. The estimated break-even hit rate was 65.35%. The adjusted placebo p-value was 1.00 over 100 full reruns. The assumed round-trip costs were 10 bp of taker fees and 2 bp of slippage, plus signed funding.

Funding was unavailable on 2,673 calls. The first available crypto candles were December 31, 2019. Gold and silver have **insufficient history**. All results are exploratory. This notebook stops at Phase 1.""")
cell("code",'''import os, platform, sys
from pathlib import Path
assert os.environ.get("COLAB_RELEASE_TAG") and Path("/content").is_dir()
assert not Path("/dev/nvidia0").exists() and not os.environ.get("COLAB_TPU_ADDR")
assert not os.environ.get("TPU_NAME")
os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
os.chdir("/content")
import numpy, pandas, pyarrow, scipy
print("Colab CPU",platform.python_version(),numpy.__version__,pandas.__version__,pyarrow.__version__,scipy.__version__)
''')
for file,title in [("history","1. Bounded archive reader and past-only eligibility"),
                   ("walk","2. Walk-forward logistic models, paired uncertainty and placebos"),
                   ("checks","3. Future perturbation, timing and numerical tests")]:
    code = (HERE/(file+".py")).read_text(encoding="utf8")
    compile(code,file,"exec")
    cell("markdown","## "+title)
    cell("code","%%writefile /content/ia_"+file+".py\n"+
         code.replace("from history import","from ia_history import").replace("from walk import","from ia_walk import"))
cell("markdown","""## 4. Run independently of production

The first month with mature labels initializes each market. Subsequent monthly fits use all labels closed by midnight. The earliest forecast for that fit is 01:00 UTC for a 02:00 target. Previous fits cover the two earlier targets when available. At 30-minute spacing, weights integrate reciprocal concurrency over the label. Hourly test labels do not overlap. The staggered model uses expanding or six-month training chosen on earlier out-of-sample Brier loss only.

Both logistic designs use signs of trailing 1, 2, 4, 8 and 12-hour returns and fixed penalties. Every null search permutes contiguous outcome blocks within each month, repeats both fits, reselects the training window, and recomputes every baseline. Costs assume 10 basis points round-trip taker fees, 2 basis points round-trip slippage and signed settlement rates at entry. Unpriced hours count toward directional accuracy only.""")
cell("code",'''import importlib, sys
for name in ("ia_checks","ia_walk","ia_history"):
    sys.modules.pop(name, None)
importlib.invalidate_caches()
from ia_history import OUT, ROOT, DATA, prepare, cpu_only, now
from ia_checks import check
from ia_walk import evaluate
cpu_only()
OUT.mkdir(parents=True,exist_ok=True)
check()
prepare()
scores = evaluate()
''')
cell("markdown","""## 5. Save summary tables and check cloud storage

Only aggregate CSV files go into the report bundle. To persist the monthly files after the session, connect Drive in the sidebar and rerun the export cell containing `save_cloud()`. No account identifiers or credentials are needed in the code.""")
cell("code",(HERE/"early.py").read_text(encoding="utf8"))
cell("code",(HERE/"backfill.py").read_text(encoding="utf8"))
cell("code",'''from hashlib import sha256
import zipfile, shutil
from google.colab import files
cpu_only()
names = "experiments scores coverage sources diagnostics folds months placebo power".split()
report = Path("/content/InsightAxis-Phase1-Report.zip")
with zipfile.ZipFile(report,"w",compression=zipfile.ZIP_DEFLATED) as archive:
    for key in names:
        path = OUT/(key+".csv")
        assert path.is_file() and path.resolve().parent == OUT
        archive.write(path,path.name)
print("Report SHA256",sha256(report.read_bytes()).hexdigest())
print("Monthly Parquet files in Colab",len(list(DATA.glob("*.parquet"))))
def save_cloud():
    drive = Path("/content/drive/MyDrive")
    if not drive.is_dir():
        print("Hosted runtime only. Drive is not mounted.")
        return
    path = drive/"InsightAxis-Phase1"/now().replace(":","-")
    path.mkdir(parents=True,exist_ok=False)
    bundle = path/"monthly-parquet.zip"
    with zipfile.ZipFile(bundle,"x",compression=zipfile.ZIP_STORED) as archive:
        for f in sorted(DATA.iterdir()):
            assert f.resolve().parent == DATA and f.suffix in (".json",".parquet")
            archive.write(f, f.name)
    with zipfile.ZipFile(bundle) as z:
        assert z.testzip() is None and len(z.namelist()) == len(list(DATA.iterdir()))
    shutil.copy2(report,path/report.name)
    print("Verified Drive archive",path,sha256(bundle.read_bytes()).hexdigest())
save_cloud()
files.download(str(report))
print("Phase 1 stopped. No further experiments scheduled.")''')
cell("code",(HERE/"summary_check.py").read_text(encoding="utf8"))

nb = dict(nbformat=4,nbformat_minor=0,
          metadata={"kernelspec":{"name":"python3","display_name":"Python 3"},
                    "colab":{"name":"InsightAxis-Phase1.ipynb","provenance":[]}},cells=cells)
dest = HERE/"InsightAxis-Phase1.ipynb"
dest.write_text(json.dumps(nb,ensure_ascii=False,indent=1),encoding="utf8")
print(dest.name,len(cells),sha256(dest.read_bytes()).hexdigest())
