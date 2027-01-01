"""Read-only provenance checks. No trading data is scored here."""
import csv
import hashlib
import json
from pathlib import Path
import sys
import zipfile

HERE = Path(__file__).resolve().parent
RUN = "Phase5C-20261231-201527"
PIN = "f8678797c79a9b2c8c9a5f8a889ffa77df08e222b52235719598a6dd81074756"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(path):
    with zipfile.ZipFile(path) as archive:
        manifest = archive.read(f"{RUN}/manifest.json")
        assert digest(manifest) == PIN
        entries = json.loads(manifest)
        assert entries == json.loads((HERE.parent / "phase5c/manifest.json").read_bytes())
        assert len(archive.namelist()) == len(entries) + 1
        for key, expected in entries.items():
            assert digest(archive.read(f"{RUN}/{key}")) == expected, key
        print(path.name, len(entries), "verified")
        audit = archive.read(f"{RUN}/checks.csv").decode().splitlines()
        checks = list(csv.DictReader(audit))
        assert len(checks) == 574 and sum(r["scored"] == "True" for r in checks) == 538
        for field in ("shock", "price_check", "embargo"):
            assert all(row[field] == "True" for row in checks), field
        print("Archived shock, price and embargo checks passed for all 574 groups")
    stage = HERE.parent / "stageA"
    hashes = json.loads((stage / "manifest.json").read_bytes())
    for key in ("monthly.csv", "daily.csv", "inventory.csv", "hourly.csv", "parity.csv"):
        assert digest((stage / key).read_bytes()) == hashes[key], key
    with (stage / "monthly.csv").open() as handle:
        rows = list(csv.DictReader(handle))
    for symbol in ("BTCUSDT", "ETHUSDT"):
        panel = [r for r in rows if r["market"] == symbol]
        assert len({r["month"] for r in panel}) == len(panel) == 84
        print(symbol, {k: sum(int(r[k]) for r in panel)
                       for k in ("files", "valid", "releases", "changed")})


if __name__ == "__main__":
    assert __debug__ and len(sys.argv) > 1
    for arg in sys.argv[1:]:
        verify(Path(arg))
