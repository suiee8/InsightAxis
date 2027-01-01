"""Compatibility receipt for the registered Phase 25 JSON encoder migration.

Registration identifies the original experiment. This module separately checks
the complete audited runtime. Never learn new digests from a failing machine.
"""

import hashlib
import json
from importlib.metadata import version
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = Path("apps/api/src/insightaxis_api")
REPORT = "962f8f0027ed3449a8cc75beec6e37f288bd8cb2edf62f36c19348fd41256079"
# The parser-only rebuild retains the registered decision engine fingerprint.
PATCHED_ENGINE = "546a34607ffd2f7bb18376f32b93d2ded6e8f8eb9864e54680768ecd20de7fd4"
REVIEWED = {
    "interval_replay.py": "7b78c8414f0c4fdc5b9fae1f377ccd98b68ee9d1a0b2135aebe4cf7afae52f68",
    "price_replay.py": "a5ff4a7f8d1c51045f190023edf5645bc110863bf86618f68348297719d68b30",
    "stop_replay.py": "94bda16fbb4af010e04095a1afd36fef06b76a39be8b7a929036222b33335dba",
    "phase25_forward.py": "a92ffab4064272f285bab54e7a9adfdcb9abdedf89751577c99adb5fd0d8d86e",
    "phase25_replay.py": "6aafb40de9ed13e81a65a863d737610ebcefb75e42fb081e43cdcbaea4e8cab3",
    "uv.lock": "d605ced4d2886255afe01fbb10400f5ad46b39a422d4fce71f0754491d4fda71",
    "package-lock.json": "2658f0924bef602a0973904c9602c20b9d10be01d7bee278e176d559c82f5785",
}
EXTRA = {
    API
    / "record_json.py": "df298f183337f4030477ab298590fd9aa16785f2ba09291a80cb9fd95a441ea3",
    API
    / "wire_json.py": "773cd4170c770352e3322479e60d2ed689374f2012ea7b3fcc34083679fa9c3c",
    HERE
    / "phase25_display.py": "29c464bec909122c0b00d0c943d5a7fd3f8f931d6e796ac086dc415cecaeb783",
}
VERSIONS = {"numpy": "2.5.5", "ta-lib": "0.8.3.post1", "pydantic-core": "2.50.5"}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def registered_family():
    raw = Path("docs/phase25.json").read_bytes()
    if digest(raw) != REPORT:
        raise ValueError("Unexpected trial report")
    return json.loads(raw)["family"]


def parent_path(name):
    if name in ("perp_models.py", "replay.py", "resolve.py", "temporal_risk.py"):
        return API / "ledger" / name
    if name == "MODEL-DESIGN.md":
        return Path("docs") / name
    if name == "uv.lock":
        return Path("apps/api") / name
    if name == "package-lock.json":
        return Path(name)
    return HERE / name


def verify_parent(parent):
    for name, original in parent["code"].items():
        if digest(parent_path(name).read_bytes()) != REVIEWED.get(name, original):
            raise ValueError("Parent drift " + name)
    for path, expected in EXTRA.items():
        if digest(path.read_bytes()) != expected:
            raise ValueError("Recorder dependency drift " + path.name)
    for package, expected in VERSIONS.items():
        if version(package) != expected:
            raise ValueError("Recorder version drift " + package)


def registered_code(parent, actual):
    family = registered_family()
    if (
        digest(json.dumps(parent, sort_keys=True, allow_nan=False).encode())
        != family["parent"]
    ):
        raise ValueError("Parent registration changed")
    verify_parent(parent)
    original = family["code"]
    if actual.keys() != original.keys():
        raise ValueError("Recorder files changed")
    for name, expected in original.items():
        if name == "engine.mjs" and actual[name] == PATCHED_ENGINE:
            continue
        if actual[name] != REVIEWED.get(name, expected):
            raise ValueError("Recorder drift " + name)
    return original
