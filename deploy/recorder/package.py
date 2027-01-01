"""Build a private migration bundle from allowlisted research paths only."""

import sqlite3
import tarfile
import tempfile
from contextlib import closing
from pathlib import Path

root = Path("data/quant-research")
files = {
    Path(name)
    for name in (
        "package-lock.json",
        "apps/api/uv.lock",
        "apps/api/pyproject.toml",
        "apps/api/README.md",
    )
}
for folder, patterns in (
    (Path("deploy/recorder"), ["*"]),
    (Path("scripts/research"), ["*.py", "*.ts"]),
    (Path("scripts/evidence"), ["*.py"]),
    (Path("docs"), ["*.json", "MODEL-DESIGN.md"]),
    (Path("apps/api/src"), ["**/*.py", "**/*.json"]),
    (
        root,
        [
            "phase25/**/*",
            "phase28/**/*",
            "phase23/trials.sqlite",
            "safe-volatility/stop-trials.sqlite",
            "safe-volatility/price-audit/trials.sqlite",
            "safe-volatility/interval-recovery/trials.sqlite",
            "safe-volatility/*USDT-2026-11-01.*",
            "blocker-audit/XAGUSDT-agg-*.json",
            "blocker-audit/XAGUSDT-2026-12-12.json",
            "blocker-audit/XAGUSDT-metrics-2026-12-12.zip",
        ],
    ),
):
    for pattern in patterns:
        files.update(p for p in folder.glob(pattern) if p.is_file())

out = Path("artifacts/recorder.tar.gz")
out.parent.mkdir(exist_ok=True)
tmp = out.with_suffix(".partial")
with (
    tempfile.TemporaryDirectory() as work,
    tarfile.open(tmp, "w:gz", compresslevel=2) as tar,
):
    for path in sorted(files):
        if (
            path.suffix in {".lock", ".tmp", ".partial", ".pyc"}
            and path.name != "uv.lock"
        ):
            continue
        if path.name.endswith(("-wal", "-shm", "-journal")):
            continue
        if path.is_symlink() or not path.resolve().is_relative_to(Path.cwd()):
            raise ValueError(path)
        source = path
        if path.suffix == ".sqlite":
            source = Path(work) / "snapshot.sqlite"
            with (
                closing(
                    sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
                ) as db,
                closing(sqlite3.connect(source)) as copy,
            ):
                db.backup(copy)
                if copy.execute("pragma quick_check").fetchone() != ("ok",):
                    raise ValueError(path)
        tar.add(source, arcname=path.as_posix(), recursive=False)
tmp.replace(out)
print(out, out.stat().st_size)
