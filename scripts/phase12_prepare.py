"""Extract the exact previously published replay engine into the ignored runtime."""

import io
import stat
import subprocess
import zipfile
from pathlib import PurePosixPath

from phase12_seed import ROOT

REVISION = "e8f57a14d9351de751458beaff69e17261488bdd"
RUNTIME = ROOT / "data" / "phase12" / "engine"
FILES = ["apps/api", "apps/web", "packages", "package.json", "package-lock.json", "scripts/stage-standalone.mjs"]


def prepare() -> None:
    marker = RUNTIME / "source-revision"
    if RUNTIME.exists():
        if not marker.is_file() or marker.read_text(encoding="ascii").strip() != REVISION:
            raise SystemExit("The existing Phase 12 runtime does not identify the pinned release revision.")
        return
    archive = subprocess.check_output(["git", "archive", "--format=zip", REVISION, "--", *FILES], cwd=ROOT)
    with zipfile.ZipFile(io.BytesIO(archive)) as source:
        for info in source.infolist():
            path = PurePosixPath(info.filename)
            if path.is_absolute() or ".." in path.parts or stat.S_ISLNK(info.external_attr >> 16):
                raise SystemExit("Unexpected archive entry in the pinned source.")
        RUNTIME.mkdir(parents=True)
        source.extractall(RUNTIME)
    marker.write_text(REVISION + "\n", encoding="ascii")


if __name__ == "__main__":
    prepare()
