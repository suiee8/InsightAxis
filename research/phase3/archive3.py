"""Archive the two research runs, then check each member against the original in Colab."""
from collect import *
from ia_targets import CLOUD,RUN,store_drive
import shutil

def save3():
    cpu_only()
    assert os.path.ismount('/content/drive') and CLOUD.is_dir()
    assert len(list(FEAT.glob("*.parquet")))==192
    assert len(list(AUX.glob("*.parquet")))==386
    assert len(pd.read_csv(REP/"scores.csv"))==105 and len(pd.read_csv(REP/"placebo.csv"))==1515
    dest=CLOUD/(P3/"run.txt").read_text()
    dest.mkdir(exist_ok=True,parents=True)
    files=sorted(f for p in [AUX,FEAT,REP] for f in p.iterdir() if f.is_file() and f.suffix in (".json",".parquet",".csv"))
    manifest={str(f.relative_to(P3)):sha256(f.read_bytes()).hexdigest() for f in files}
    tag=datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    bundle=dest/f"Phase3-{tag}.zip"
    with zipfile.ZipFile(bundle,"x",compression=zipfile.ZIP_STORED,allowZip64=True) as z:
        for f in files:
            z.write(f,str(f.relative_to(P3)))
        z.writestr("manifest.json",json.dumps(manifest,indent=2))
        z.writestr("phase2.txt",RUN.read_text())
    with zipfile.ZipFile(bundle) as z:
        assert len(z.namelist())==len(files)+2
        for k,v in manifest.items():
            assert sha256(z.read(k)).hexdigest()==v
    shutil.copytree(REP,dest/("reports-"+tag))
    print("VERIFIED DRIVE",bundle,len(files),"members",bundle.stat().st_size,"bytes",flush=True)

def both():
    from google.colab import drive
    cpu_only()
    if not os.path.ismount('/content/drive'):
        drive.mount('/content/drive')
    assert os.path.ismount('/content/drive')
    store_drive()
    save3()
    os.sync()
    print("BOTH RESEARCH ARCHIVES VERIFIED. Stop after Phase 3.",flush=True)

def report():
    from IPython.display import display, HTML
    import base64
    keys="scores months folds placebo experiments availability sources macro_sources".split()
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as z:
        for k in keys:
            f=REP/(k+".csv")
            assert f.resolve().parent==REP
            z.write(f,f.name)
    blob=buf.getvalue()
    print("P3 SUMMARY",sha256(blob).hexdigest(),len(blob))
    text=base64.b64encode(blob).decode("ascii")
    display(HTML(f'<a download="InsightAxis-Phase3-Report.zip" href="data:application/zip;base64,{text}">Download Phase 3 aggregate tables</a>'))
    a=pd.read_csv(REP/"scores.csv")
    print(a[(a.market=="ALL")&(a.model=="macro")][["h","accuracy","coverage","net_trade_bp","trade_lo","trade_hi","positive","months","pass_all"]].round(5).to_string(index=False))
    print("Research completed through Phase 3 only. Separate Drive verification required.")
