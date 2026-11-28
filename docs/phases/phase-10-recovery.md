# Phase 10 evidence recovery

**The original Windows development results were not reproduced.** Fresh pre-holdout downloads reproduced the source candle defect that stops the registered preflight. The original Windows inputs and machine-generated trial artifacts remain unavailable. All 21 configurations are Unvalidated, no configuration is nominated, and the final holdout remains sealed.

## Artifact inventory

| Artifact | Location and status |
| --- | --- |
| Later full Windows import | `<evidence-root>\history.duckdb`, `parquet\`, `import.log`, and `import-audit.json` were reported from the user's Windows PC. The cloud checkout has the supplied audit excerpts and preflight error. The DuckDB and Parquet files themselves are unavailable here. |
| Original Windows development evidence | The runner at `0ef1337` defaults to `data/evidence` and writes under `data/evidence/development`. The original absolute paths and any overrides are unconfirmed. The generated `results.json`, `trial-run.json`, `results.md`, per-variant JSON, original receipts, archives and logs were absent from the visible cloud workspace, shared folders and Git history. |
| Tracked development results | The [results table](phase-10-results.md) transcribes the supplied run and records the claimed input hash. It contains 42 reported train and validation rows and 21 matching configuration fingerprints. The raw results and individual sensitivity and regime outputs remain unavailable. |
| Earlier cloud stores | The previous partial cloud import was removed at the user's request. The earlier pre-holdout audit stores are described in the [archive audit](phase-10-audit.md#archive-verification). The only DuckDB file in the current checkout was the application OHLCV cache. No off-machine copy of the original evidence was found in the configured workspace. |
| Registered source | The exact tree at `0ef13373145f03a8b1eb54ddb77cc7dc010cff79` was extracted from Git into a separate temporary directory for hashing and parser comparison. The active checkout and registered source were kept separate. |

## Coverage and source integrity

The later Windows output accounts for all 11,052 planned archive partitions. These totals are reported from that machine.

| Dataset | Planned | Imported | Reported missing |
| --- | ---: | ---: | ---: |
| Klines | 1,632 | 1,632 | 0 |
| Funding rate | 102 | 102 | 0 |
| Aggregate trades | 6,212 | 6,212 | 0 |
| Futures metrics | 3,106 | 3,045 | 61 |
| **Total** | **11,052** | **10,991** | **61** |

Full-store checksum counts, local Parquet corruption counts, aggregate-trade boundary flags and full-window volume reconciliation are unverified because the full store and audit JSON are unavailable. A receipt marked imported records the import outcome. A ZIP checksum verifies published bytes. Source records can still fail chronology or coverage.

For the independent source check, the upper bound was **2025-03-01 UTC exclusive**, the last complete monthly archive boundary before the registered holdout. The scan fetched the official ZIPs and their `.CHECKSUM` files into a new directory, verified SHA-256 before conversion, and kept source records unchanged. Manifest digests hash the sorted lines `partition key<TAB>ZIP SHA-256<LF>`. [Binance public data archive](https://data.binance.vision/) · [Archive formats and checksums](https://github.com/binance/binance-public-data)

| Fresh source scope | Planned | ZIP checksum verified | Missing at origin | Manifest SHA-256 |
| --- | ---: | ---: | ---: | --- |
| Complete-month klines | 1,312 | 1,312 | 0 | `7452ccfe9011e042eaf9f1b0211acb2247921e8d3d41dad087e6c6afc8e8fe75` |
| Complete-month funding | 82 | 82 | 0 | `bc8f4862a1a1994ff89682b21d757aac4feaf8b0302a166ab393ff096abd5997` |
| Daily futures metrics | 2,494 | 2,433 | 61 | `247f4c61356955d20bfe08cf08d2e514d4a45bdb87f89b70e5bc47dc751c070f` |

All 3,827 available ZIPs matched their published checksums. The candle and funding manifest digests match the earlier independent audit. The candle scan converted 241,916 rows against 241,918 expected. It found four misaligned closes, two missing intervals, four price jumps above 50% and one intrabar range above 2×. The outliers are daily XRPUSDT in July 2023, SOLUSDT in November 2022, TRXUSDT in December 2024, and BCHUSDT in March 2024. The price and range flags are review signals. The registered candle blockers are the timestamps and gaps below.

| Spot 1h series | Open (UTC) | Observed close epoch ms | Early by | ZIP SHA-256 |
| --- | --- | ---: | ---: | --- |
| BTCUSDT | 2021-12-24 04:00 | 1640321994362 | 5,637 ms | `b01133a69b22aa7904742a06a892ff3811152377f61e23977051a937afe2fbaa` |
| ETHUSDT | 2021-12-24 04:00 | 1640321996158 | 3,841 ms | `7cec67435b94112e7d1a8ec45b4d0167735102d12cb8649699aedf5018b09a80` |
| BTCUSDT | 2023-03-24 12:00 | 1679661581646 | 1,218,353 ms | `7f2afb8e0179a57ac31eab5205660298ba5eb77039ac2e21aef9b715ff3d06ce` |
| ETHUSDT | 2023-03-24 12:00 | 1679661583061 | 1,216,938 ms | `90d268be1e0d39f7411f88ca3c0f21fe110fee7ff3c1dd054555e1fea6e22d8d` |

Binance's separate spot REST endpoint returned all four exact close timestamps. Both the verified ZIPs and REST skip from the 12:00 bar to 14:00 UTC on 2023-03-24 for both symbols. This establishes that the stored anomaly originates in Binance's published records, with corroboration across Binance services. The exchange-side cause remains unverified. [BTCUSDT December REST response](https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&startTime=1640314800000&endTime=1640322000000&limit=10) · [ETHUSDT March REST response](https://data-api.binance.vision/api/v3/klines?symbol=ETHUSDT&interval=1h&startTime=1679655600000&endTime=1679666400000&limit=10)

The 61 absent ETHUSDT USD-M metrics ZIPs from 2021-10-01 through 2021-11-30 each returned HTTP 404. The December 1 control returned 200. None of those metrics are read by the registered configurations. The input reader loads klines and funding only. Historical aggregate-trade flow is likewise outside trial selection, and the previous one-day sample is the available evidence for volume reconciliation. [Input reader](../../scripts/evidence/archive_inputs.py) · [Volume reconciliation sample](phase-10-audit.md#archive-verification)

The verified metrics ZIPs contain 700,370 data rows in format 2. The CSVs contain blanks and out-of-order timestamps, including a backward jump from 12:30 to 00:20 UTC in the 2024-03-04 BTCUSDT file. The raw gap counter accumulates positive jumps in file order, so reordering inflates it. An independent comparison of raw timestamps against the expected 5-minute grid found 197 missing slots on BTCUSDT and 137 on ETHUSDT within available files, with no off-grid or duplicate timestamps. No source CSV or receipt was changed. The isolated format-1 parser rejected another 656 rows from these same ZIPs. The new metrics ZIP manifest differs from the earlier audit aggregate, and the earlier per-file receipts are unavailable to locate which ZIPs differ.

## Reproduction blockers

1. **Confirmed source candle defects.** The December 2021 BTCUSDT spot 1h receipt is the first failure in the supplied Windows preflight. The receipt gate checks that series even though spot simulations use 4h and 1d. The verified input also has the ETHUSDT early close and the March 2023 defects above. The gate, dates and source timestamps were preserved.
2. **Legacy funding parser.** Running the parser from `0ef1337` against the same 82 verified ZIPs reproduced 42 rejected scientific-notation rows, 36 in complete train or validation months. It kept 7,440 rows. The existing format-2 correction kept all 7,482. For each symbol, the maximum difference from either adjacent event's funding interval was 31 ms, within the benchmark's 60,000 ms tolerance. The strict importer counters flagged 2,076 apparent within-partition funding gaps in these files. These flags remain visible as raw diagnostics. The independent schedule check found no missing settlement intervals in the scanned window.
3. **Original evidence unavailable.** The reported input hash cannot be recomputed from the Windows artifacts available here. A fresh source ZIP manifest is a different quantity from the registered input hash of accepted, normalized arrays. Both the data and generated trial artifacts are needed to compare exact output bytes or independently recompute the statistics.
4. **The recovery checkout has a different code identity.** The registered fingerprint includes the evaluation source digest, which includes the importer. The format-2 parser and receipt guard changed that digest relative to `0ef1337`. Static fingerprint checks matched 21 of 21 on the isolated original tree and zero of 21 on the recovery checkout at `5d539a6`. The later repository cleanup added a trial-budget guard before data access. The historical fingerprints and results remain pinned to the original revision. [Repository cleanup](../repository-cleanup.md)

## Provenance comparison

| Field | Original reported or registered | Recovered or verified |
| --- | --- | --- |
| Git revision | `0ef13373145f03a8b1eb54ddb77cc7dc010cff79` reported | Exact Git object and tracked files verified |
| Evaluation code SHA-256 | Embedded in the original fingerprints | `bc5c1dfa5b6ff576e40030f7d0ce0ceb2cd46f767ae12d82c51ba3358de21c4b` for the isolated tree. Recovery checkout `5d539a6` had `0f894f90dcfb78469e935dae22264b5d05dabad0d7f9a99a01e06103b71207a8` |
| Protocol SHA-256 (LF normalized) | Final registered file at `0ef1337` | `49eda426daf7b4ceccc8e1144a573b4f4c77b4311ad5148117e2cc92dca763eb` at both revisions |
| Register SHA-256 (Git bytes) | Frozen 21-configuration grid | `ec293932158a6d3dfe0eb7721171dfd09b5183acf94ee2a2c06c6941cc03a414` at both revisions. The Windows run's raw register bytes are unavailable |
| Fingerprints and trials | 21 distinct configuration fingerprints, 21 reported trials | All 21 match the isolated code and protocol. The supplied result table matches all 42 train and validation rows by ID and fingerprint. The original attempt manifest is unavailable |
| Seed and costs | Seed 104729, 10 bp fee and 2 bp adverse slippage per side, plus historical funding | Confirmed in isolated code and protocol. Runtime manifest unavailable |
| Validated input SHA-256 | `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` reported | Unavailable. The supplied preflight stopped before an input hash or trial |

The original grid was committed at `489fcee`. The explicit sparse-sample rule was added at runner commit `c822a2d`, the final fingerprints were regenerated at `0ef1337`, and `36aa4e2` recorded the development results. The protocol and register bytes are identical at the last two commits.

Neither byte-for-byte nor statistical reproduction is established. The original reported result remains intact. All paired validation intervals against distinct references included zero, and every available validation mean-R interval included zero. There is no evidence to start fresh strategy experiments. Recovering the original Windows development output directory and the original pre-holdout receipt export is the next useful evidence step if those files are still available.

## Audit recovery changes

- The read-only auditor accepts an original format-1 store or the current format-2 store. Previously a format-1 database silently looked entirely unimported because it was filtered using the current importer format. Mixed or unknown formats now report an explicit error.
- The audit reports partition totals and localizes nonzero integrity flags. Optional `--verify-parquet` compares stored filenames and SHA-256 digests without a repair or write. Source checksum status is kept separate from local Parquet status. Both the stock resume check and the Windows parallel helper use filenames to resume, so the optional byte check can catch damage those checks miss.
- Use `--skip-volume-reconciliation` for a receipt-only inventory. To verify stored Parquet bytes while preserving the pre-holdout boundary, combine `--verify-parquet --skip-volume-reconciliation --end 2025-03-01`. This reads only complete pre-holdout partitions. Existing raw ZIPs and receipts stay unchanged.
- Targeted archive and audit tests passed (**8**), including legacy receipt inventory, mixed-format rejection, changed bytes, missing shards and read-only checks. Ruff and `git diff --check` passed. Simulation, metrics, replay and application suites were unchanged in this recovery and were skipped. No strategy trial or holdout analysis was run.
