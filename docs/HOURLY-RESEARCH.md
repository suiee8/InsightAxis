# Daily research and recovery checks

The existing five-minute batch now verifies the latest daily SQLite backup and runs a separate hourly forecasting experiment once the UTC data backlog clears. The recorder continues to own the evidence journal. The experiment has no write path to model selection, the API, exchange accounts or the frontend.

## Data and evaluation

The extractor reads up to 90 closed UTC days starting no earlier than the Phase 28 registration. It checks each stored receipt, market, day, hourly sequence, candle range and volume. A missing, disputed or malformed hourly series excludes that entire market-day from this experiment. Exclusions stay in the report. This deliberately skips disputed silver days even if the separate registered pipeline can reconcile them.

Each row uses the six completed hours ending one full hour before the target opens. From 07:00 to 23:00 UTC, the label is whether that hour closed above its open. No window crosses midnight. Seven eligible days initialize each market. The model fits only earlier days, freezes its transforms and predicts the next day. The comparison includes historical up frequency, two momentum inputs and a six-feature ridge logistic model. Lower Brier scores indicate smaller probability errors for this target.

This exploratory test has a different target from the active barrier model. Its directional scores cannot establish profitability, risk-adjusted returns or eligibility for promotion. Retain the [forward paper tests](ADAPTIVE-LEARNING.md), including stressed costs, drawdown, sample size and rollback.

## Operations

Run from the project root in the locked API environment. An example cutoff of 2026-12-29 excludes December 29. Use a closed UTC date with verified receipts.

```sh
python deploy/recorder/check.py --live --daily
python scripts/research/hourly_dataset.py --end 2026-12-29
python scripts/research/hourly_experiment.py artifacts/hourly/<dataset-digest>.json
python scripts/research/hourly_notebook.py --end 2026-12-29
```

The batch writes a checksummed report to `data/quant-research/phase28/research-checks.json` atomically. A successful repeat for the same day reuses the report. A failed restoration or fit records a batch problem for retry. The restoration uses a temporary in-memory copy and checks SQLite integrity, entry counts and every journal fingerprint. No live database is replaced. Monitor the [health timer](../deploy/recorder/README.md) and inspect the journal on failure.

The local CLI names datasets by content digest. Keep datasets, reports, generated notebooks and backups outside Git. The notebook embeds only numeric market features, timestamps, labels, exclusions and provenance digests. It runs on CPU with NumPy, without a mounted drive, credentials or network requests. Check available compute before using Colab. The runtime records elapsed time and peak Python allocations. Compute units are provider metering and remain unknown locally.

## Reproducibility

Compare the dataset digest, experiment code digest, NumPy version, per-market prediction digests and scores. Runtime and peak allocations vary. Tests cover future-label isolation, the one-hour gap, invalid input, duplicate timestamps, repeat runs and backup tampering.

The adaptive engine reserves non-overlapping windows before decoding full payloads. It retains paper priority and the previous order for simultaneous markets. Weekly fitting reuses tree split masks across targets and scores each calibration input once per model. A tighter threshold can only remove the lowest-loss eligible choice. Independent scoring is checked in the adaptive tests. No promotion or rollback criterion changes.
