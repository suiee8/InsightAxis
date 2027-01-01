"""Build the self-contained CPU notebook without reading or writing market data."""
from pathlib import Path
import json,hashlib

here=Path(__file__).resolve().parent
prior=here.parent/"phase1"
cells=[]
def cell(code,md=False):
    text=code.strip()
    cid=hashlib.sha256(text.encode()).hexdigest()[:12]
    data=dict(cell_type="markdown" if md else "code",metadata=dict(id=cid),source=text.splitlines(True))
    if not md:
        compile(text.split("\n",1)[1] if text.startswith("%%") else text,cid,"exec")
        data.update(execution_count=None,outputs=[])
    cells.append(data)

cell("""# InsightAxis · Phase 2
**One-hour, four-hour and daily barriers** · Hosted free CPU · Exploratory only

Run on a fresh Google Colab CPU. Connect Google Drive using Files → Mount Drive to retain the training files after the hosted runtime ends. The storage cell must print VERIFIED DRIVE. If it does not, run that cell again after connecting Drive.

All market data stays in the hosted runtime and the private Drive archive. Only the optional summary link contains aggregate tables. The latest permitted candle is December 30, 2026 at 23:59 UTC. No production or forward-test sources are loaded.""",True)
cell("""import os,sys,platform
from pathlib import Path
assert os.environ.get('COLAB_RELEASE_TAG') and Path('/content').is_dir()
assert not Path('/dev/nvidia0').exists() and not os.environ.get('COLAB_TPU_ADDR') and not os.environ.get('TPU_NAME')
os.environ.update(OPENBLAS_NUM_THREADS="1",OMP_NUM_THREADS="1",MKL_NUM_THREADS="1")
os.chdir('/content')
import numpy,pandas,pyarrow,scipy
print("Hosted CPU",platform.python_version(),numpy.__version__,pandas.__version__,pyarrow.__version__,scipy.__version__)""")
src=(prior/"history.py").read_text().split("def reduce_month")[0].replace("Phase 1.","Phase 2.").replace("InsightAxis-Phase1","InsightAxis-Phase2").replace("n = 6  # last Phase 0 trial","n = 215  # last Phase 1 trial")
fit=(prior/"walk.py").read_text()
fit=fit[:fit.index('def policy(')].replace('from history import','from ia_sources import')
fit=fit[:fit.index('NAMES =')]+fit[fit.index('K = 1 <<'):fit.index('SETTINGS =')]+fit[fit.index('def logistic('):]
for fname,title,body in [
    ("sources","Archive receipt and UTC safeguards",src),
    ("fit","Grouped logistic solver and synchronized weekly permutations",fit),
    ("targets","One-minute settlement, Parquet inputs and Drive storage",None),
    ("eval","Walk-forward comparison with horizon-specific gaps",None),
    ("checks","Leakage tests and independent summary checks",None)]:
    if not body:
        body=(here/("evaluate.py" if fname=="eval" else fname+".py")).read_text()
    cell("### "+title,True)
    cell("%%writefile /content/ia_"+fname+".py\n"+body)
cell("""## Run the historical comparison

Each call precedes entry by one hour. Before the call, the latest 30 completed horizon returns determine sample volatility. The barrier is half that volatility or 1.5 times the assumed round-trip cost, whichever is higher. Costs are 10 basis points for taker fees plus 2 for slippage, with realized funding used only at settlement.

An unresolved double hit has no safe direction and loses the barrier on either trade. A timeout is labeled no-trade and pays the actual return if traded. Abstaining earns zero. Only completed earlier months determine the logistic training window. All model selection repeats in 100 block shuffles for each horizon.""",True)
cell("""import importlib
for name in ('ia_sources','ia_fit','ia_targets','ia_eval','ia_checks'):
    sys.modules.pop(name,None)
importlib.invalidate_caches()
from ia_targets import init,acquire,targets,store_drive,OUT
from ia_eval import evaluate
from ia_checks import checks,verify
print(init())
checks()
acquire()
targets()""")
cell("""evaluate()
verify()""")
cell("""## Save and verify the permanent Drive copy
This cell checks every archived file against the source. It can be rerun independently after connecting Google Drive. The backup includes monthly minute inputs, funding, targets, features, receipts, metrics and the complete experiment ledger.""",True)
cell("store_drive()")
cell("""## Aggregate tables
The link below includes only reports. The minute files and individual labels never enter the notebook output.""",True)
cell("""from IPython.display import display, HTML
import zipfile,io,base64,hashlib
reports="scores months folds placebo experiments coverage labels sources".split()
buf=io.BytesIO()
with zipfile.ZipFile(buf,'w',compression=zipfile.ZIP_DEFLATED) as z:
    for key in reports:
        f=OUT/(key+'.csv')
        assert f.resolve().parent==OUT
        z.write(f,f.name)
raw_report=buf.getvalue()
print("SUMMARY",hashlib.sha256(raw_report).hexdigest(),len(raw_report))
payload=base64.b64encode(raw_report).decode('ascii')
display(HTML(f'<a download="InsightAxis-Phase2-Report.zip" href="data:application/zip;base64,{payload}">Download the aggregate Phase 2 tables</a>'))
print("Phase 2 stopped.")""")
notebook=dict(nbformat=4,nbformat_minor=0,metadata={"kernelspec":{"name":"python3","display_name":"Python 3"},
              "colab":{"name":"InsightAxis-Phase2.ipynb","provenance":[]}},cells=cells)
(here/"InsightAxis-Phase2.ipynb").write_text(json.dumps(notebook,indent=1,ensure_ascii=False),encoding="utf8")
print(len(cells),"cells checked")
