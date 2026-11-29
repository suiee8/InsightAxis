# Phase 10 evidence recovery

**The original Windows development outputs and input snapshot have been recovered, and the approved A1 rerun has now numerically reproduced the original train and validation payloads.** The original artifacts are still labeled **run on invalid data, not evidence** because the original format-1 snapshot omitted 84 expected SPOT 1h receipts. The A1 run uses the frozen four-partition exclusion list, passed the fail-closed gate, and exactly matches all 21 original configuration payloads. This is not holdout validation: all 21 configurations remain Unvalidated, no configuration is nominated, and the final holdout remains sealed.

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
| Git revision | `e40364731c987648ccef66851422862d39cb8ed4` | Exact match in both recovered manifests |
| Evaluation code SHA-256 | `bc5c1dfa5b6ff576e40030f7d0ce0ceb2cd46f767ae12d82c51ba3358de21c4b` | Independently recomputed from the `e40364731c98` Git tree; exact match |
| Protocol SHA-256 (LF normalized) | `49eda426daf7b4ceccc8e1144a573b4f4c77b4311ad5148117e2cc92dca763eb` | Independently recomputed from `e40364731c98`; exact match |
| Register SHA-256 (Git bytes) | `ec293932158a6d3dfe0eb7721171dfd09b5183acf94ee2a2c06c6941cc03a414` | Independently recomputed from `e40364731c98`; exact match |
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

The original grid was committed at `2664a5938b47`. The explicit sparse-sample rule was added at runner commit `19f3d36dcbd1`, the final fingerprints were regenerated at `e40364731c98`, and `2ccf6279ffe5` recorded the development results. The protocol and register bytes are identical at the last two commits.

At the initial recovery stage, the recovered `results.json` and per-trial JSONs were compared directly without executing the strategy runner. Each individual JSON matched its aggregate counterpart on common fields; the aggregate added cross-trial DSR/PBO and paired-comparison metrics. That established consistency among recovered artifacts, not numerical reproduction. The A1 numerical rerun and exact comparison are recorded in the section below. The original results remain intact.

## Audit recovery changes

- The read-only auditor accepts an original format-1 store or the current format-2 store. Previously a format-1 database silently looked entirely unimported because it was filtered using the current importer format. Mixed or unknown formats now report an explicit error.
- The audit reports partition totals and localizes nonzero integrity flags. Optional `--verify-parquet` compares stored filenames and SHA-256 digests without a repair or write. Source checksum status is kept separate from local Parquet status. Both the stock resume check and the Windows parallel helper use filenames to resume, so the optional byte check can catch damage those checks miss.
- Use `--skip-volume-reconciliation` for a receipt-only inventory. To verify stored Parquet bytes while preserving the pre-holdout boundary, combine `--verify-parquet --skip-volume-reconciliation --end 2025-03-01`. This reads only complete pre-holdout partitions. Existing raw ZIPs and receipts stay unchanged.
- The evaluator now requires every planned candle and funding receipt before checking receipt flags. This closes the demonstrated hole where an absent spot 1h receipt silently skipped the source defect. The focused regression is `test_preflight_rejects_missing_required_spot_hourly_receipt`.
- At the time of this initial recovery work, `test_backtest_protocol.py` passed (**12**) and no strategy trial or holdout analysis was run. Subsequent A1 tests and the authorized rerun are recorded below.

## Phase 10 A1 rerun

The approved run ID `phase10-a1-rerun-2026-11-28` completed once for each of the 21 frozen fingerprints. The 21 rerun attempts and 21 original attempts are in `docs/EVIDENCE-ATTEMPTS.csv`; there are 21 unique variants against the 30-variant cap. The actual ledger check rejects a third attempt for `B0-1d`, and the focused tests reject a third attempt and an unregistered variant. The run did not tune or select a configuration.

### Provenance and comparison

The fail-closed A1 preflight passed. The strategy calculation sources match original commit `e40364731c987648ccef66851422862d39cb8ed4`. The runtime harness commit was `2240d5271f8c4c6010167261a65b5574bbb8003c`, with evaluation-code SHA-256 `f9ec60c198538ff9f46369557eff63af2653b5822a8edc985a5c47236b9e8e08`. A1 protocol commit `6bd6e55f34ea784379192f99219a5259b6d22bd7` was recorded in the run metadata; its SHA-256 is `d57d1933cdc16b776ce391674a9c8bba7a70fc593bb3a842a65b45e61030a3de`. The unchanged fingerprint identity retains the original evaluator SHA-256 `bc5c1dfa5b6ff576e40030f7d0ce0ceb2cd46f767ae12d82c51ba3358de21c4b` and original protocol SHA-256 `49eda426daf7b4ceccc8e1144a573b4f4c77b4311ad5148117e2cc92dca763eb`. Seed `104729`, the 10 bp fee and 2 bp slippage per side, the 0.5x/2x/3x and target-first sensitivities, and historical funding match the frozen protocol. The input SHA-256 `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` is equal to the recovered run's.

The historical outputs are **run on invalid data, not evidence**. Every per-trial metrics object, daily nominal return series, purged-train return series, fingerprint and aggregate selection result compares exactly equal between the historical JSON and the A1 rerun. The table gives the requested base-cost trade count, mean R after costs, and 95% interval by configuration and split; every row matches exactly. There was no metric difference to attribute to data, calculation code, or nondeterminism. No choice was made between old and new results. The exact match is explained by the four A1-excluded partitions being `klines/spot/BTCUSDT/1h/2021-12-01`, `klines/spot/ETHUSDT/1h/2021-12-01`, `klines/spot/BTCUSDT/1h/2023-03-01`, and `klines/spot/ETHUSDT/1h/2023-03-01`. None is consumed by the 21 strategies; all registered strategy arrays and their input digest remain unchanged.

Output directory: `<evidence-root>\phase10-a1-rerun-2026-11-28\`. The `rerun-provenance.json` sidecar binds the run ID to the result hashes. SHA-256 values:

| Artifact | SHA-256 |
| --- | --- |
| `results.json` | `daff0a7b564e4b9a5f0b05dc3cffcaa844fb544f4497ff49222523e44f75ae89` |
| `results.md` | `d51b8ce9bf2ab1dec9b0c2e1321e76b35f7ca0e55e82428452770a1fec34e56` |
| `trial-run.json` | `cea35b42c5c52332659c385c1ffeb86891c1dff81b17f60ffc482e801352c8b5` |
| `rerun-provenance.json` | `b23ebd9a29ba06a36fcb4a6c618b2b01950775279cde42b5228680978c912f189` |

| Configuration | Split | Original (trades; mean R; 95% CI) | A1 rerun (trades; mean R; 95% CI) | Match |
| --- | --- | --- | --- | --- |
| B0-1d | train | 14; 1.389820; not estimable | 14; 1.389820; not estimable | yes |
| B0-1d | validation | 14; 0.359049; not estimable | 14; 0.359049; not estimable | yes |
| B1-DON-4h | train | 684; 0.343001; [-0.015237, 0.778558] | 684; 0.343001; [-0.015237, 0.778558] | yes |
| B1-DON-4h | validation | 352; 0.164861; [-0.142837, 0.518350] | 352; 0.164861; [-0.142837, 0.518350] | yes |
| B1-DON-1d | train | 125; 0.671153; [0.051795, 1.349824] | 125; 0.671153; [0.051795, 1.349824] | yes |
| B1-DON-1d | validation | 79; 0.159786; [-0.605520, 1.241098] | 79; 0.159786; [-0.605520, 1.241098] | yes |
| B1-EMA-4h | train | 473; 0.331072; [-0.085892, 0.865323] | 473; 0.331072; [-0.085892, 0.865323] | yes |
| B1-EMA-4h | validation | 239; 0.134990; [-0.191200, 0.484185] | 239; 0.134990; [-0.191200, 0.484185] | yes |
| B1-EMA-1d | train | 77; 0.734772; [-0.075718, 1.762958] | 77; 0.734772; [-0.075718, 1.762958] | yes |
| B1-EMA-1d | validation | 43; 0.350792; [-0.625979, 1.898223] | 43; 0.350792; [-0.625979, 1.898223] | yes |
| B2-EW-1d | train | 255; 0.259589; [0.075081, 0.522256] | 255; 0.259589; [0.075081, 0.522256] | yes |
| B2-EW-1d | validation | 126; 0.221249; [-0.003849, 0.466340] | 126; 0.221249; [-0.003849, 0.466340] | yes |
| B2-IV-1d | train | 255; 0.226386; [0.070925, 0.415536] | 255; 0.226386; [0.070925, 0.415536] | yes |
| B2-IV-1d | validation | 126; 0.199580; [-0.002810, 0.425564] | 126; 0.199580; [-0.002810, 0.425564] | yes |
| B3-4h | train | 3533; -0.218384; [-0.307060, -0.133070] | 3533; -0.218384; [-0.307060, -0.133070] | yes |
| B3-4h | validation | 1677; -0.096596; [-0.221909, 0.028519] | 1677; -0.096596; [-0.221909, 0.028519] | yes |
| B3-1d | train | 587; 0.033949; [-0.173673, 0.239955] | 587; 0.033949; [-0.173673, 0.239955] | yes |
| B3-1d | validation | 344; -0.136797; [-0.370418, 0.091475] | 344; -0.136797; [-0.370418, 0.091475] | yes |
| H1-4h | train | 2928; -0.194893; [-0.287221, -0.112618] | 2928; -0.194893; [-0.287221, -0.112618] | yes |
| H1-4h | validation | 1504; -0.077473; [-0.211789, 0.050049] | 1504; -0.077473; [-0.211789, 0.050049] | yes |
| H1-1d | train | 587; 0.033949; [-0.173673, 0.239955] | 587; 0.033949; [-0.173673, 0.239955] | yes |
| H1-1d | validation | 342; -0.130267; [-0.364537, 0.097640] | 342; -0.130267; [-0.364537, 0.097640] | yes |
| H2-4h | train | 1710; -0.067957; [-0.176204, 0.035555] | 1710; -0.067957; [-0.176204, 0.035555] | yes |
| H2-4h | validation | 830; -0.104995; [-0.238546, 0.029890] | 830; -0.104995; [-0.238546, 0.029890] | yes |
| H2-1d | train | 259; 0.072088; [-0.149644, 0.286708] | 259; 0.072088; [-0.149644, 0.286708] | yes |
| H2-1d | validation | 143; -0.179559; [-0.443821, 0.066613] | 143; -0.179559; [-0.443821, 0.066613] | yes |
| H3-4h | train | 2511; -0.203573; [-0.304680, -0.105157] | 2511; -0.203573; [-0.304680, -0.105157] | yes |
| H3-4h | validation | 1191; -0.105383; [-0.245600, 0.027912] | 1191; -0.105383; [-0.245600, 0.027912] | yes |
| H3-1d | train | 458; -0.093693; [-0.265301, 0.082751] | 458; -0.093693; [-0.265301, 0.082751] | yes |
| H3-1d | validation | 268; -0.162263; [-0.408939, 0.067899] | 268; -0.162263; [-0.408939, 0.067899] | yes |
| H4-4h | train | 2000; -0.177301; [-0.275582, -0.084139] | 2000; -0.177301; [-0.275582, -0.084139] | yes |
| H4-4h | validation | 885; -0.090923; [-0.268537, 0.081643] | 885; -0.090923; [-0.268537, 0.081643] | yes |
| H4-1d | train | 374; 0.009309; [-0.220966, 0.233953] | 374; 0.009309; [-0.220966, 0.233953] | yes |
| H4-1d | validation | 168; -0.050323; [-0.352370, 0.209696] | 168; -0.050323; [-0.352370, 0.209696] | yes |
| H5-4h | train | 3533; -0.218384; [-0.307060, -0.133070] | 3533; -0.218384; [-0.307060, -0.133070] | yes |
| H5-4h | validation | 1677; -0.096596; [-0.221909, 0.028519] | 1677; -0.096596; [-0.221909, 0.028519] | yes |
| H5-1d | train | 587; 0.033949; [-0.173673, 0.239955] | 587; 0.033949; [-0.173673, 0.239955] | yes |
| H5-1d | validation | 344; -0.136797; [-0.370418, 0.091475] | 344; -0.136797; [-0.370418, 0.091475] | yes |
| H6-4h | train | 2241; -0.067896; [-0.283378, 0.165502] | 2241; -0.067896; [-0.283378, 0.165502] | yes |
| H6-4h | validation | 1058; 0.065984; [-0.186285, 0.353882] | 1058; 0.065984; [-0.186285, 0.353882] | yes |
| H6-1d | train | 418; 0.400754; [-0.128031, 1.074519] | 418; 0.400754; [-0.128031, 1.074519] | yes |
| H6-1d | validation | 228; 0.591321; [-0.522172, 2.314145] | 228; 0.591321; [-0.522172, 2.314145] | yes |

### DSR, PBO, and validation status

The DSR sensitivity uses the same 21 valid daily Sharpe estimates and compares `N=21` unique configurations with `N=42` recorded attempts. Per-split daily Sharpe variances are `0.005176597502` for train and `0.002472528950` for validation. The concatenated train/validation variance frozen for future holdout scoring is `0.0037455422982089425` from 21 valid estimates.

| Variant | Train DSR N=21 | Train DSR N=42 | Validation DSR N=21 | Validation DSR N=42 | PBO family |
| --- | ---: | ---: | ---: | ---: | --- |
| B0-1d | 0.0385 | 0.0118 | 0.2009 | 0.1390 | not applicable |
| B1-DON-4h | 0.0872 | 0.0286 | 0.2167 | 0.1504 | B1 0.4286 |
| B1-DON-1d | 0.0319 | 0.0097 | 0.1248 | 0.0821 | B1 0.4286 |
| B1-EMA-4h | 0.0909 | 0.0287 | 0.1445 | 0.0946 | B1 0.4286 |
| B1-EMA-1d | 0.0265 | 0.0075 | 0.1631 | 0.1117 | B1 0.4286 |
| B2-EW-1d | 0.0914 | 0.0332 | 0.3074 | 0.2262 | B2 0.9143 |
| B2-IV-1d | 0.0835 | 0.0297 | 0.3143 | 0.2321 | B2 0.9143 |
| B3-4h | 0.0000 | 0.0000 | 0.0037 | 0.0017 | ENGINE 0.0000 |
| B3-1d | 0.0009 | 0.0001 | 0.0114 | 0.0058 | ENGINE 0.0000 |
| H1-4h | 0.0000 | 0.0000 | 0.0051 | 0.0024 | ENGINE 0.0000 |
| H1-1d | 0.0009 | 0.0001 | 0.0116 | 0.0060 | ENGINE 0.0000 |
| H2-4h | 0.0000 | 0.0000 | 0.0015 | 0.0007 | ENGINE 0.0000 |
| H2-1d | 0.0026 | 0.0005 | 0.0027 | 0.0012 | ENGINE 0.0000 |
| H3-4h | 0.0000 | 0.0000 | 0.0100 | 0.0051 | ENGINE 0.0000 |
| H3-1d | 0.0002 | 0.0000 | 0.0068 | 0.0033 | ENGINE 0.0000 |
| H4-4h | 0.0000 | 0.0000 | 0.0039 | 0.0018 | ENGINE 0.0000 |
| H4-1d | 0.0010 | 0.0002 | 0.0875 | 0.0545 | ENGINE 0.0000 |
| H5-4h | 0.0000 | 0.0000 | 0.0037 | 0.0017 | ENGINE 0.0000 |
| H5-1d | 0.0009 | 0.0001 | 0.0114 | 0.0058 | ENGINE 0.0000 |
| H6-4h | 0.0000 | 0.0000 | 0.0740 | 0.0450 | ENGINE 0.0000 |
| H6-1d | 0.0087 | 0.0020 | 0.1238 | 0.0804 | ENGINE 0.0000 |

PBO uses the original 21-configuration set, with 70 CSCV splits and no undefined splits: B1 `30/70` (0.4286), B2 `64/70` (0.9143), engine/H `0/70` (0.0000), and joint selection excluding B0 `2/70` (0.0286). B0 was the buy-and-hold benchmark; B1 contains the four Donchian/EMA configurations; B2 contains the two cross-sectional momentum benchmarks; B3 and H1–H6 are the engine family. These are development and validation results only. Every distinct-reference paired 95% interval includes zero, no configuration is nominated, and all 21 remain **Unvalidated**. The final holdout was not loaded into any strategy, statistic, or plot.

### Integrity-only holdout audit and remaining limits

The full-window receipt inventory has 11,052 planned partitions: 10,991 imported, 61 missing, and all 10,991 imported ZIP checksums verified. Missing partitions are all ETHUSDT USD-M metrics; they are outside the registered benchmark inputs. The pre-holdout Parquet audit verified 8,815/8,815 imported partitions, with 61 missing, zero corrupt, and zero unverified. A separate integrity-only audit covered complete monthly partitions from `2025-03-01` through `2026-01-01`; the registered holdout starts on `2025-03-10`, and the boundary-month partition was checked for integrity only. The audit verified 2,176/2,176 imported partitions by source checksum, row count, and Parquet hash; zero were missing, corrupt, or unverified. It counted 1,805,803,869 receipt rows. Together, 10,991 imported partitions are Parquet-verified and 61 are missing; none are classified corrupt or unverified.

The corrected audit's timestamp-only checks found two actual discontinuities outside benchmark inputs: BTCUSDT and ETHUSDT USD-M metrics on 2025-08-29 each have three missing 5-minute slots. Funding settlement checks use the 60-second tolerance; receipt counters that previously treated settlement jitter or unsorted metrics as gaps were not used as the corrected continuity result. AggTrades have irregular timestamps and no fixed cadence; their holdout integrity record therefore checks source receipt/checksum, Parquet digest, and raw row count, not regular-grid continuity. Aggregate-trade volume reconciliation to klines remains undone. A superseded first holdout audit incorrectly counted derived `flow.parquet` rows as raw aggTrades rows; corrected audit v2 hashes the flow file separately and counts only raw trade shards. It found no corrupt or unverified Parquet partitions.

The access log is `<evidence-root>\holdout-access-log.csv`; every record has classification `integrity-only`. Corrected audit v2 is saved separately at `<local-run-artifacts>\phase10-holdout-integrity-audit-v2.json`, SHA-256 `5c27ed4162ecb6069cbd7874c56649ffae68973efa822c7757bc9eaa4eab0610`. It records `holdout_price_access=false`. The four excluded SPOT 1h partitions remain untouched; 4h and 1d data are separately imported. No original ZIP, receipt, Parquet, historical result, or holdout price was modified or committed.

The focused tests (`test_backtest_protocol.py` and `test_binance_import.py`) passed (**31**); Ruff and `git diff --check` passed. The corrected funding-timestamp tolerance, sorted metrics continuity accounting, and explicit frozen-fingerprint/runtime-provenance separation are covered by targeted tests. No holdout approval exists. The remaining blockers are the 61 nonbenchmark ETHUSDT metrics archives, four frozen SPOT 1h exclusions, and unperformed aggTrades-to-kline volume reconciliation; none changes the current edge status.
