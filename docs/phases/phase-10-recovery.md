# Phase 10 evidence recovery

**The original Windows development outputs and input snapshot have been recovered.** Their metadata, input digest, fingerprints, individual output payloads, and tracked results table were checked directly without rerunning strategy trials. This is artifact-level provenance recovery, not an independent numerical reproduction. All 21 configurations remain Unvalidated, no configuration is nominated, and the final holdout remains sealed.

## Artifact inventory

| Artifact | Location and status |
| --- | --- |
| Later format-2 import | The read-only audit target is `<evidence-root>\history.duckdb` and `parquet\`, with `import.log` and the existing `import-audit.json`. Hashes are recorded below. This is distinct from the original benchmark input snapshot. |
| Original Windows run outputs | Recovered under `<project-root>\data\evidence\development\`: `results.json`, `trial-run.json`, generated `results.md`, all 21 per-configuration JSON files, `engine.mjs`, and cached decision JSONs under `decisions\`. The output directory and its copies were left unchanged. |
| Original input snapshot and receipts | `<project-root>\data\evidence\phase10-inputs\history.duckdb` and the 1,515-row export `<project-root>\data\evidence\windows-input-format1-receipts.json` were recovered. `windows-input-verification.json` binds the snapshot file SHA-256 and receipt-export SHA-256 to the recorded input SHA-256. |
| Run and verification records | `run-phase10-windows.py`, `windows-input-verification.json`, and `windows-results-reverification.json` are present. The verification record says the original access log was not found. The logs that are present are import/reconciliation logs, not the original strategy-run stdout. |
| Tracked development results | The [results table](phase-10-results.md) has 42 train/validation rows. Its table cells match the generated `results.md` exactly. Per-configuration output payloads also match the shared aggregate JSON fields; the aggregate adds cross-configuration DSR/PBO and paired-comparison fields. |
| Recovery package and backups | `phase10-recovery.zip` and `phase10-recovery-package\` contain duplicate aggregate results/manifest files (the result file hashes match the primary outputs); the ZIP has no per-configuration JSONs. Searches of the existing `backups`, `InsightAxis-10.3-clean`, Documents, Desktop, Downloads, and OneDrive trees found no additional copies. |
| Original raw ZIPs | No complete set of the original source ZIPs was found. The saved receipt export and DuckDB snapshot are retained as recovered provenance; the later format-2 Parquet store is not substituted for them. |

### Preserved artifact hashes

Evidence file paths below are absolute. Hashes were calculated from the existing files; no recovered evidence file was rewritten.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| `<project-root>\data\evidence\development\results.json` | 3,903,763 | `620bcb648f87feb8235f229c659547f09a19ed4b26efcc79dfac79c63cabbe39` |
| `<project-root>\data\evidence\development\trial-run.json` | 2,899 | `285c08cff03afc9869ddb4747329367729219f62ea47697b78fa828bfc012bd1` |
| `<project-root>\data\evidence\development\results.md` | 8,703 | `b7e6aeb27db947f6f9d08d5233d052b807707b2523dcf94edcb899e34d3f2f8e` |
| `<project-root>\data\evidence\development\engine.mjs` | 155,833 | `8f60d3505def1c2ce8f6cd05007b91ada213a65025c7e570fa552028d5b72b3e` |
| `<project-root>\data\evidence\phase10-inputs\history.duckdb` | 9,973,760 | `567ed89adb210287837d1b1ec5260f33455f1f2747e13b8f4054b37f86f25cb9` |
| `<project-root>\data\evidence\windows-input-format1-receipts.json` | 982,606 | `4496641f1ee24f6d7afc2d244c2551c48c9e02da1c503d3c455cb1f1acd4c3c3` |
| `<project-root>\data\evidence\windows-input-verification.json` | 765 | `c085e0afa69ed2ecdedd987e3cf4538523f6386a08f54946207db32848966fa5` |
| `<project-root>\data\evidence\windows-results-reverification.json` | 118 | `6f37bbcbb380e910c580a2cfba5fb37f243af9269f81d72d37d7e1b23aead0fa` |
| `<project-root>\data\evidence\run-phase10-windows.py` | 1,192 | `e5b143ebe8aa474506157b818c8b973434f36eaabc73e6497c874d53c40e6c59` |
| `<project-root>\data\evidence\phase10-recovery.zip` | 783,221 | `162521d50e41b370eb8edb4d277149cad48c73fff4601dbe0a558e20fcef7ca3` |
| Tracked `docs/phases/phase-10-results.md` | 12,191 | `c7b27882325c14955b20cf80afda4efae9d74ce1499a8e31a7e73cbe4375b8df` |

The 21 individual files are all in `<project-root>\data\evidence\development\`:

| File | SHA-256 |
| --- | --- |
| `B0-1d.json` | `f69b40ce329aa38afcf1ef3b34fb91562d302e08ec9ef3bc2091db1b5fa81a8a` |
| `B1-DON-1d.json` | `8a35fc52512ec685179460719c61b8210cc3c62c5db895ec8a5e20f2318b85d6` |
| `B1-DON-4h.json` | `6982f38184ca83af6790eb2b3252161a75c532b11d84bf9c6be8dab76bc6eea3` |
| `B1-EMA-1d.json` | `5e9d06940dcd8bfa7f0fcaca9ea0aab5477b6c2f2a72d82e875f551eba8ad0aa` |
| `B1-EMA-4h.json` | `f8db00670cd0573830fb4bc6459b38e36666082d268aba279c8722cef544b0c4` |
| `B2-EW-1d.json` | `92b8ee71b59f785d34968aa1e98ab2bdaf92cc1be73e854460e9f226a76eaea1` |
| `B2-IV-1d.json` | `cce1b548a343c92e81381d74b43f9f4bee7e13f361aa5cc66b5e8f3f9a1d0482` |
| `B3-1d.json` | `dad21840f7384765417133709e8cdcba81a9472976169cf789abcf0486670725` |
| `B3-4h.json` | `3ad3549d9d7abd43de9f9013543a61784f40b841f3e425837842f386e0c2a9a3` |
| `H1-1d.json` | `fb39b74ac9972f300ac9b8b065ece3c37ed3fdff3bead6783f7e23a6c38432c9` |
| `H1-4h.json` | `d60d7d9217341e768fdf624196940d2e9d6f37f441d9b81f41d3b46a1e3631b1` |
| `H2-1d.json` | `c4f2ba2df239e934a589d42f20c35be9d1844c90aea05439a871f061307aaf2a` |
| `H2-4h.json` | `d631c925e862ae21c49627dfc3e4e5a865f2fc617aaf5d87df33bd4449b801e7` |
| `H3-1d.json` | `afb13da1f0580f698cef46d1a5cae275f0257b05d7c6117a7b7c8a2cb82cb0e6` |
| `H3-4h.json` | `b8506640797c253ea0cd31d5210bb7acde5eef9916adb01ea1febf5611d24679` |
| `H4-1d.json` | `569c8935382a4535efe239f1cf22988947277aac23d63439b631c0c8b7ed907e` |
| `H4-4h.json` | `b8cbbc6fe9d25911254b003706b1fc5f06896d2134f7b723968b3186900fd64a` |
| `H5-1d.json` | `0a076032dff92205e2693cfe94106f8bb22425a84249d03f979f9c00fe489a2a` |
| `H5-4h.json` | `a767cd209b1e41269ddc9032101612b7aa189ad52ce2310ea2107b35bd7bfa40` |
| `H6-1d.json` | `8cc9f926c0bcda289a4f0b52ecce777ffb32b19255e1d9d4449624c4e7ee5024` |
| `H6-4h.json` | `0ccdb690b6b19735d6e87de01e0c7aeb6dc764b07f458f13ffe36608c8e824e0` |

The original-run access log remains unavailable. Present local maintenance logs are distinct from that run: `<project-root>\data\evidence\aggtrade-backfill.log` (`00bec3aca5bd5137c30b223c8919c045649da6ea94d0b380654bc9de0a2004ce`), `aggtrade-backfill-errors.log` (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`), `aggtrade-resume-2022-03.log` (`147d5a27755248348f1c3f7bba2aef2e7be05d5429ff38da7fec71b0baba8c9a`), `build-metrics-v2.log` (`81dbf3b3dc04bb53ff0bb4f1dddb1d71ee71a29d4052bf5a08e9ccca77f6b36c`), and `build-v2-inputs.log` (`1ba238194a5509a5f64396ef78b93341175aae7efed0daf2095c45c613445c5f`). The later format-2 files are `<evidence-root>\history.duckdb` (`dfc1ff24771b36e7e05baccb035ba34320128e5cf87dc2e5de79c7579bc949f0`), `import.log` (`9e45e1cbd8145fd57002d66cca485d6fe540c42879a03efe0b7d9374dd5d553c`), and `import-audit.json` (`04fe7b02d22fe32cf76b7f7a6609896439600f080d356123827a8544f00663ca`).

## Coverage and source integrity

The later format-2 Windows store was audited read-only with `scripts/evidence/audit_import.py --root <evidence-root> --skip-volume-reconciliation`. The new receipt-only output is saved separately as `<local-run-artifacts>\phase10-receipt-audit.json`.

| Dataset | Planned | Imported | Reported missing |
| --- | ---: | ---: | ---: |
| Klines | 1,632 | 1,632 | 0 |
| Funding rate | 102 | 102 | 0 |
| Aggregate trades | 6,212 | 6,212 | 0 |
| Futures metrics | 3,106 | 3,045 | 61 |
| **Total** | **11,052** | **10,991** | **61** |

The read-only inventory confirms 10,991 imported receipts and 61 missing receipts, all missing ETHUSDT USD-M metrics partitions. All 10,991 imported ZIP receipts have verified source checksums; there are no checksum-unverified imported partitions. This receipt-only inventory does not check local Parquet bytes or perform aggregate-trade volume reconciliation. A receipt marked imported records the import outcome. A ZIP checksum verifies published bytes. Source records can still fail chronology or coverage.

The separate Parquet audit used `--verify-parquet --skip-volume-reconciliation --end 2025-03-01`, excluding the sealed holdout and using only complete pre-holdout partitions. Its 8,876 planned partitions include 8,815 imported and verified partitions, 61 missing partitions, zero corrupt Parquet partitions, and zero imported partitions with unverified Parquet bytes. All 8,815 imported ZIP checksums also verified. Missing partitions are not classified as corrupt or unverified. Aggregate-trade volume reconciliation was skipped as requested.

| Audit scope | Planned | Imported | Missing | Source ZIP checksums verified | Parquet verified | Parquet corrupt | Parquet unverified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Full-window receipt inventory (2021-10-01–2026-01-01) | 11,052 | 10,991 | 61 | 10,991 | Not checked | Not checked | Not checked |
| Pre-holdout Parquet audit (2021-10-01–2025-03-01) | 8,876 | 8,815 | 61 | 8,815 | 8,815 | 0 | 0 |

The new audit outputs are outside the evidence store and saved separately:

- Receipt inventory: `<local-run-artifacts>\phase10-receipt-audit.json`, SHA-256 `c6b647a9dc20a2c357ba1914ac360b916c59ff31ecfb07984ba90267e69388fd`.
- Pre-holdout Parquet verification: `<local-run-artifacts>\phase10-parquet-audit.json`, SHA-256 `bdb4779d3f84c5b865954d5b902915a775a77c4f3897d84a55142b53c6725206`.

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

## Reproduction blockers and original pass diagnosis

1. **Confirmed source candle defects.** The format-2 receipt audit finds two misaligned BTCUSDT spot 1h partitions and one missing interval, and the same two misalignments and one missing interval for ETHUSDT. The defects are the December 2021 early closes and the March 2023 skipped 13:00 bars listed above; Binance archives and REST corroborate them. Source timestamps were preserved.
2. **Why the original preflight passed.** The recovered format-1 input snapshot contains zero spot 1h receipts, although 84 monthly spot 1h receipts were expected through the pre-holdout boundary. Its other required candle/funding inputs are present, and the frozen input validator reproduces the exact recorded input SHA-256. The old `check_receipts` iterated imported receipts but never required the expected receipt set, so the absent spot hourly series—and its known defects—were never checked. This was an incomplete-coverage pass, not evidence that the Binance candles were valid. A targeted fail-closed receipt-completeness fix and test are now in the evaluator.
3. **Legacy funding parser.** The format-1 parser rejected valid scientific-notation rates. The recovered `data\evidence\repair-funding.py` (SHA-256 `719e946fb41d1fdf47821ec744677c207817bbe517165c523e518331f05c32fa`) re-read checksum-matched official archives, converted rate text with `Decimal`, and wrote recovered-row counts into receipts. The original snapshot records 44 such rows across its 84 funding partitions: 6 warmup, 36 train/validation, and 2 in the March 2025 boundary month. The independent comparison of 82 complete pre-holdout ZIPs likewise found 42 rejected rows (36 train/validation); the format-2 parser keeps these values natively. The independent schedule check found no missing settlement intervals within the evaluated window. This recovery work was historical; no repair script was run in this task.
4. **Other missing archives.** The 61 missing ETHUSDT USD-M metrics partitions are outside the registered benchmark inputs. Metrics, aggregate trades, and liquidation data remain separate audits and are not used to select these trials.
5. **No numerical rerun.** The recovered outputs and source snapshot are internally consistent, but no strategy trial was rerun, and no statistics were independently recomputed from a fresh trial execution. Original raw ZIPs and the original strategy-run access log remain unavailable.

## Provenance comparison

| Field | Original reported or registered | Recovered or verified |
| --- | --- | --- |
| Git revision | `0ef13373145f03a8b1eb54ddb77cc7dc010cff79` | Exact match in both recovered manifests |
| Evaluation code SHA-256 | `bc5c1dfa5b6ff576e40030f7d0ce0ceb2cd46f767ae12d82c51ba3358de21c4b` | Independently recomputed from the `0ef1337` Git tree; exact match |
| Protocol SHA-256 (LF normalized) | `49eda426daf7b4ceccc8e1144a573b4f4c77b4311ad5148117e2cc92dca763eb` | Independently recomputed from `0ef1337`; exact match |
| Register SHA-256 (Git bytes) | `ec293932158a6d3dfe0eb7721171dfd09b5183acf94ee2a2c06c6941cc03a414` | Independently recomputed from `0ef1337`; exact match |
| Input SHA-256 | `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` | Frozen input validator recomputed this exact value from `phase10-inputs\history.duckdb` |
| Trial count / attempt manifest | 21 declared configurations | 21 results and 21 attempts; `trial-run.json` metadata exactly equals `results.json` metadata |
| Fingerprints | 21 frozen fingerprints | All 21 independently recomputed from commit, protocol, and grid; each matches the register, attempt manifest, aggregate JSON, and individual JSON |
| Seed and costs | Seed 104729; base 10 bp fee + 2 bp slippage/side, half/double/triple scenarios and target-first sensitivity | Exact match in both recovered manifests |
| Existing result outputs | 42 train/validation rows | All 42 generated Markdown table rows match the tracked table exactly; all common per-trial JSON fields match the aggregate |
| Current evaluator after fix | Historical identity above | `64f4868f4a54820f72740d6ce046d96f2b1a8908c2f4a038cfd2b6d7d21f5f23`; differs intentionally because the new receipt-completeness guard is part of evaluation source. The frozen protocol, register, and fingerprints were not changed |

All 21 recovered configuration fingerprints match the frozen register:

| Configuration | Fingerprint |
| --- | --- |
| B0-1d | `5371465db8e18030` |
| B1-DON-4h | `b90ec643560c0c3c` |
| B1-DON-1d | `358bf8a3bb2294ce` |
| B1-EMA-4h | `b5355e12e81f3f77` |
| B1-EMA-1d | `fe419a66f12ad309` |
| B2-EW-1d | `f814d602306551e4` |
| B2-IV-1d | `75c3e82e15c4c671` |
| B3-4h | `b048b510949e6bf8` |
| B3-1d | `cc56ed669f9c4047` |
| H1-4h | `422986f62e8a057e` |
| H1-1d | `ef2d6edc54b64fc0` |
| H2-4h | `fc9718578cc2b61b` |
| H2-1d | `b0ed44dcead518ea` |
| H3-4h | `2017e7d1ae3260a5` |
| H3-1d | `650d0faa99fb3c44` |
| H4-4h | `f1b61a8a9b41bd22` |
| H4-1d | `2eb79bc6c1e8bbe9` |
| H5-4h | `b1fda1b69a3f4c73` |
| H5-1d | `1ec9b63e94670859` |
| H6-4h | `b81ecd0a77cca3e6` |
| H6-1d | `d6c6dedbeaf3734d` |

The original grid was committed at `489fcee`. The explicit sparse-sample rule was added at runner commit `c822a2d`, the final fingerprints were regenerated at `0ef1337`, and `36aa4e2` recorded the development results. The protocol and register bytes are identical at the last two commits.

The recovered `results.json` and per-trial JSONs were compared directly without executing the strategy runner. Each individual JSON matches its aggregate counterpart on common fields; the aggregate adds cross-trial DSR/PBO and paired-comparison metrics. The generated `results.md` and the tracked [results table](phase-10-results.md) contain the same 42 rows. This establishes consistency among recovered artifacts, not independent numerical reproduction. The original results remain intact. All distinct-reference paired validation intervals include zero, all available validation mean-R intervals include zero, no configuration is nominated, and all 21 remain Unvalidated. The holdout remains sealed.

## Audit recovery changes

- The read-only auditor accepts an original format-1 store or the current format-2 store. Previously a format-1 database silently looked entirely unimported because it was filtered using the current importer format. Mixed or unknown formats now report an explicit error.
- The audit reports partition totals and localizes nonzero integrity flags. Optional `--verify-parquet` compares stored filenames and SHA-256 digests without a repair or write. Source checksum status is kept separate from local Parquet status. Both the stock resume check and the Windows parallel helper use filenames to resume, so the optional byte check can catch damage those checks miss.
- Use `--skip-volume-reconciliation` for a receipt-only inventory. To verify stored Parquet bytes while preserving the pre-holdout boundary, combine `--verify-parquet --skip-volume-reconciliation --end 2025-03-01`. This reads only complete pre-holdout partitions. Existing raw ZIPs and receipts stay unchanged.
- The evaluator now requires every planned candle and funding receipt before checking receipt flags. This closes the demonstrated hole where an absent spot 1h receipt silently skipped the source defect. The focused regression is `test_preflight_rejects_missing_required_spot_hourly_receipt`.
- `test_backtest_protocol.py` passed (**12**); Ruff and `git diff --check` passed. The strategy runner, simulation, metrics, replay, and application suites were not run. No strategy trial or holdout analysis was run.
