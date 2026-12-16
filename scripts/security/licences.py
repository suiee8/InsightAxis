"""Check application components in CycloneDX reports. Unknown licences require review."""

import argparse
import json
import re
import sys
from importlib import metadata
from pathlib import Path

ALLOWED = {
    "MIT",
    "MIT-0",
    "ISC",
    "0BSD",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "Apache-2.0",
    "Apache-2.0-with-LLVM-exception",
    "PSF-2.0",
    "Python-2.0",
    "MPL-2.0",
    "CC0-1.0",
    "CC-BY-4.0",
    "Unlicense",
    "LGPL-3.0-or-later",
    "LGPL-2.1-or-later",
    "LGPL-3.0-only",
    "Zlib",
    "BlueOak-1.0.0",
    "Unicode-3.0",
}
NAMES = {
    "Apache 2.0": "Apache-2.0",
    "Apache License 2.0": "Apache-2.0",
    "Apache Software License": "Apache-2.0",
    "3-Clause BSD License": "BSD-3-Clause",
    "MIT License": "MIT",
    "Python Software Foundation License": "PSF-2.0",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0",
}


def installed(component):
    # uv's CycloneDX export can lack licence metadata. Never guess across versions.
    try:
        info = metadata.metadata(component["name"])
    except metadata.PackageNotFoundError:
        return []
    if info["Version"] != component["version"]:
        return []
    if expression := info.get("License-Expression"):
        return [{"expression": expression}]
    labels = [
        x.split(" :: ")[-1]
        for x in info.get_all("Classifier", [])
        if x.startswith("License :: OSI Approved :: ")
    ]
    return [{"license": {"name": x}} for x in labels or [info.get("License") or ""]]


# Exact lock entries with licence text in the verified Linux wheel but incomplete metadata.
WHEELS = {
    ("numba", "0.68.1"): "BSD-2-Clause",
    ("peewee", "4.5.3"): "MIT",
    ("ta-lib", "0.8.3.post1"): "BSD-2-Clause",
    ("uvloop", "0.22.1"): "Apache-2.0 OR MIT",
}


def review(item, use_installed):
    licenses = item.get("licenses", [])
    if not licenses and use_installed and item["purl"].startswith("pkg:pypi/"):
        licenses = installed(item)
    if item["purl"].startswith("pkg:pypi/"):
        wheel = WHEELS.get((item["name"].lower(), item.get("version")))
        if wheel and (
            not licenses
            or all(
                e.get("license", {}).get("name", "")
                in (("", "BSD License", "BSD") if wheel == "BSD-2-Clause" else ("",))
                and not e.get("expression")
                and not e.get("license", {}).get("id")
                for e in licenses
            )
        ):
            licenses = [{"expression": wheel}]
    for entry in licenses or [{}]:
        raw = entry.get("license", {})
        label = entry.get("expression") or raw.get("id") or raw.get("name") or ""
        # The setuptools vendor copy retains the upstream LICENSE and classifier.
        if item["purl"] == "pkg:pypi/autocommand@2.2.2" and label == "LGPLv3":
            label = "LGPL-3.0-only"
        expression = NAMES.get(label, label).replace(
            "Apache-2.0 WITH LLVM-exception", "Apache-2.0-with-LLVM-exception"
        )
        ids = set(re.findall(r"[\w.+-]+", expression)) - {"AND", "OR"}
        if not ids or ids - ALLOWED:
            return True
    return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--installed", action="store_true")
    parser.add_argument("reports", nargs="+", type=Path)
    args = parser.parse_args()
    pending = set()
    for path in args.reports:
        components = json.loads(path.read_text(encoding="utf8"))["components"]
        packages = [
            c
            for c in components
            if c.get("purl", "").startswith(("pkg:npm/", "pkg:pypi/"))
        ]
        if not packages:
            raise SystemExit("Missing application packages in SBOM")
        for item in packages:
            if review(item, args.installed):
                pending.add(item["name"])
    print("Packages requiring licence review:", len(pending))
    for name in sorted(pending):
        print(re.sub(r"[^a-zA-Z0-9_.@/-]", "?", name)[:100])
    sys.exit(bool(pending))


if __name__ == "__main__":
    main()
