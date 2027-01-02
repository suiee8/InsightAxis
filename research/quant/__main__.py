"""Reproduce the archived pre-holdout comparison from the repository root."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .data import archive, partition
from .experiment import Experiment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/quant-research/phase23/klines/um"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/quant-results.json"))
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--rolling", action="store_true")
    args = parser.parse_args()
    start, stop = 1577836800000, 1735689600000
    with TemporaryDirectory() as tmp:
        run = Experiment(Path(tmp) / "cache")
        for asset in ("BTCUSDT", "ETHUSDT"):
            frame = archive(args.root, asset, "4h", start, stop)
            partition(tmp, frame, asset, "crypto", "4h")
            run.add(tmp, asset, start, stop)
        try:
            result = run.run(len(frame) - 2 * 365 * 6, 365 * 6, args.epochs, args.rolling)
        finally:
            run.close()
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
