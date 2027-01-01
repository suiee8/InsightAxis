"""Build a portable Colab notebook from verified, public candle features only."""

import argparse
import base64
import gzip
import json
from datetime import date
from pathlib import Path

from hourly_dataset import collect
from insightaxis_api.ledger.automation import atomic, encode, sha


def notebook(end):
    raw = encode(collect(end))
    packed = base64.b64encode(gzip.compress(raw, mtime=0)).decode()
    source = Path(__file__).with_name("hourly_experiment.py").read_bytes()
    code = source.decode().split('if __name__ == "__main__":')[0]
    code = code.replace(
        "hashlib.sha256(Path(__file__).read_bytes()).hexdigest()", repr(sha(source))
    )
    cells = []

    def cell(kind, text):
        meta = {"outputs": [], "execution_count": None} if kind == "code" else {}
        cells.append(
            {
                "cell_type": kind,
                "metadata": {},
                "id": f"hourly-{len(cells)}",
                "source": text.splitlines(keepends=True),
                **meta,
            }
        )

    cell(
        "markdown",
        f"""# InsightAxis · Hourly forecast evaluation

Uses closed UTC days before **{end}**. Run all cells on CPU. No API keys, installs, Drive access or
market connections are required. The notebook contains derived public market features and outcomes.
It cannot publish a model or place an order.

Each forecast uses six closed hours followed by a one-hour gap. The target is whether the next hour
closes above its open. The first seven eligible days train the first model. Each following day is
tested once, using only earlier days for training. Lower Brier scores mean smaller probability errors.
These results measure direction only and do not establish trading returns.""",
    )
    cell("code", code.rstrip())
    cell(
        "markdown",
        "## Verify the input and fit each day\nThe digest covers the precise dataset used locally.",
    )
    chunks = "\n".join(
        "    " + repr(packed[i : i + 96]) for i in range(0, len(packed), 96)
    )
    cell(
        "code",
        f"""import base64
import gzip

packed = (
{chunks}
)
raw = gzip.decompress(base64.b64decode(packed))
report = measure(raw, '{sha(raw)}')
print('Data digest', report['result']['dataset'])
print('Excluded symbol-days', len(report['result']['excluded']))""",
    )
    cell(
        "markdown",
        "## Compare forecasts on the same hours\nPrior rate uses only the historical frequency of up hours. "
        "Momentum uses two returns. The full model also uses volatility, range, volume and taker imbalance.",
    )
    cell(
        "code",
        """print(f'{"Market":12} {"Hours":>6} {"Prior rate":>12} {"Momentum":>12} {"Full model":>12}')
for market, metrics in report['result']['markets'].items():
    if not metrics['scored']:
        print(market, metrics['status'])
        continue
    scores = metrics['brier']
    print(f"{market:12} {metrics['scored']:6d} {scores['prior_rate']:12.5f} "
          f"{scores['momentum']:12.5f} {scores['six_features']:12.5f}")
print('Seconds', round(report['elapsed_seconds'], 3))
print('Peak traced bytes', report['peak_traced_bytes'])
print('NumPy', report['numpy'], 'Python', report['python'])
print('Compute units are tracked by Colab separately.')""",
    )
    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {
                "name": "python3",
                "display_name": "Python 3",
                "language": "python",
            }
        },
        "cells": cells,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    target = Path("artifacts/hourly") / f"InsightAxis-{args.end}.ipynb"
    atomic(
        target, json.dumps(notebook(args.end), indent=1, ensure_ascii=False).encode()
    )
    print(target)
