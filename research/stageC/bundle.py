from pathlib import Path
import zipfile, hashlib, json

root = Path("../..").resolve()
target = Path("InsightAxis-Final.zip")
files = [
    Path("../requirements.txt"),
    Path("../README.md"),
    Path("../phase5h/registry.csv"),
]
for name in ["../stageA", "../stageB", "."]:
    files.extend(
        p
        for p in Path(name).iterdir()
        if p.is_file() and p.suffix in {".md", ".py", ".json", ".ipynb", ".csv"}
    )
web = root / "apps/web"
files.extend(web.glob("public/replay/*"))
files.extend(web.glob("src/components/dashboard/ScenarioReplay*"))
files.extend(
    web / "src" / p
    for p in [
        "components/dashboard/ChartPanel.tsx",
        "components/dashboard/Dashboard.tsx",
        "app/trading/page.tsx",
        "app/evidence/page.tsx",
        "app/planner/planner.tsx",
        "app/layout.tsx",
        "app/opengraph-image.tsx",
    ]
)
manifest = {}
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
    for f in files:
        k = f.resolve().relative_to(root).as_posix()
        assert k not in manifest
        data = f.read_bytes()
        manifest[k] = hashlib.sha256(data).hexdigest()
        z.writestr(k, data)
    z.writestr("handoff.json", json.dumps(manifest, indent=2))
with zipfile.ZipFile(target) as z:
    assert z.testzip() is None
    for k, h in manifest.items():
        assert hashlib.sha256(z.read(k)).hexdigest() == h
print(len(files), target.stat().st_size)
