"""Assemble the two-phase notebook from code only."""
from pathlib import Path
import json,hashlib
here=Path(__file__).resolve().parent
nb=json.loads((here.parent/"phase2"/"InsightAxis-Phase2.ipynb").read_text(encoding="utf8"))
nb["metadata"]["colab"]["name"]="InsightAxis-Phases-2-3.ipynb"
cells=nb["cells"][:15]
def add(src,md=False):
    src=src.strip()
    c=dict(cell_type="markdown" if md else "code",metadata=dict(id=hashlib.sha256(src.encode()).hexdigest()[:12]),source=src.splitlines(True))
    if not md:
        if not src.startswith("%pip"):
            compile(src.split("\n",1)[1] if src.startswith("%%") else src,"<source>","exec")
        c.update(execution_count=None,outputs=[])
    cells.append(c)
cells[0]["source"][0]="# InsightAxis · Phases 2 and 3\n"
add("""## Phase 3 · Historical availability and incremental tests
Stay on a free CPU. All source and feature files remain in Colab and are saved to private Drive in the final cell. The cutoff is unchanged. Historical results are exploratory. Metals have insufficient history. Changes to data releases or archive availability can change the sample. The manifest records the inputs for each run.""",True)
add("%pip -q install pypdf")
mods=["collect","macro3","features3","compare3","archive3"]
for name in mods:
    add("%%writefile /content/"+name+".py\n"+(here/(name+".py")).read_text(encoding="utf8"))
add("""for module in ("collect","macro3","features3","compare3","archive3"):
    sys.modules.pop(module,None)
importlib.invalidate_caches()
import collect,macro3,features3,compare3,archive3
collect.collect()
macro3.build()
features3.build()""")
add("""## Paired walk-forward tests
The fixed expanding logistic model first uses return signs alone. Then it adds flow and intensity, lagged funding and premium, published positioning, BTC lead for ETH, calendar and scheduled FOMC events, and dated dollar and yield releases for metals. Every design is refit for 100 permutations. Scores and matched differences include all priced opportunities. No test-period feature selection is performed.""",True)
add("compare3.run()")
cells.extend(nb["cells"][17:19])
add("archive3.report()")
add("""## Permanent storage
Connect Drive if prompted. The last cell writes and checks both full archives in My Drive / InsightAxis-Research. The two VERIFIED DRIVE lines and the final verification message confirm the copy. No trading or subsequent phases run.""",True)
add("archive3.both()")
nb["cells"]=cells
(here/"InsightAxis-Phases-2-3.ipynb").write_text(json.dumps(nb,ensure_ascii=False,indent=1),encoding="utf8")
print(len(cells),"source-only cells")
