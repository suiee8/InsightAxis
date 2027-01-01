# InsightAxis Stage A | Historical input audit

**The rebuild reproduced the archived hourly positioning feature. No trading trial ran.** Existing public file revisions cannot recover original release times for the missing periods. Exclude those observations until a contemporaneous copy with a verifiable receipt is available. Keep every setup unvalidated.

[Monthly coverage](monthly.csv) | [Annual counts](annual.csv) | [Inventory](inventory.csv) | [Daily observations](daily.csv) | [As-of hourly inputs](hourly.csv) | [Leak checks](parity.csv) | [Colab CPU notebook](InsightAxis-StageA.ipynb)

## Publication and availability

The [Binance archive](https://github.com/binance/binance-public-data) describes next-day daily files. That schedule does not identify the first release time or original contents of a rewritten file. The current [S3 last-modified field](https://docs.aws.amazon.com/AmazonS3/latest/API/API_Object.html) dates the object version. Public version listing returned HTTP 403. For example the January 1, 2025 BTC archive has a November 26, 2026 modification time. Assigning its values to January 2 would assume information we cannot verify.

We enumerated the daily and monthly USD-M metrics prefixes for each symbol through December 30, 2026 UTC. No monthly files matched. Each ZIP matched a prior SHA-256 receipt or its published checksum. We sorted each day's in-symbol observations by timestamp, checked duplicate OI values for conflicts (none), and required positive finite first and last OI at two or more distinct timestamps. This reproduces the original within-day log change. It is not a rolling 24-hour return. The ratio field is no longer required for OI.

| Market | Daily files | Valid endpoints | Timely releases | Median timely delay after day end |
|---|---:|---:|---:|---:|
| BTC | 2,312 | 2,309 | 275 | 433 min |
| ETH | 1,856 | 1,856 | 276 | 433.5 min |
| Gold | 385 | 383 | 44 | 428.5 min |
| Silver | 358 | 358 | 44 | 428.5 min |

Use the next minute after the earliest recorded modification for identical bytes, never earlier than UTC day end. Only completed days released before the historical cutoff and at most 72 hours old are eligible. Choose the newest eligible observation as of each call. Older late uploads cannot displace newer information. Missing values remain missing. The reported delays describe usable archived versions only. They cannot establish real-time API latency. Daily rows with usable=False are audit records and must never enter signals.

| Year | BTC hourly coverage | ETH hourly coverage |
|---|---:|---:|
| 2020–2022 | 0% | 0% |
| 2023 | 47.63% | 47.64% |
| 2024 | 18.07% | 18.07% |
| 2025 | 0% | 0% |
| 2026 | 11.99% | 11.99% |

Monthly files and releases are grouped by observation date. Opportunity denominators use the frozen Phase 5C entry month and the information cutoff one hour before entry. Blank coverage means no eligible grid. Zero means opportunities existed but no fresh OI was observable. On all 129,529 hourly rows across the four markets, the rebuilt availability flags and OI signs matched Phase 5C exactly. Scaled values matched at float32 tolerance. The independent chronological release replay also matched.

## Thresholds and timing checks

[Phase 3 design](../phase3/features3.py) clips to [-3,3] and casts to float32. The [Phase 5C notebook](../phase5c/InsightAxis-Phase5C-Replay.ipynb) uses these cutoffs.

| Feature | Before clipping | Decision |
|---|---|---|
| x6 | 3 times (2 times buyer base share minus 1) | Below -0.6 means below 40%. Equality is excluded. |
| x9 | 5,000 times delayed funding fraction | Absolute value at least 1 means at least 2 bp. |
| x11 | 2,000 times delayed mean premium fraction | Absolute value at least 0.4 means at least 2 bp. |

Checks use thresholds cast to feature precision, testing both signs and equality across 20,002 combinations. Values within float32 rounding distance cannot be distinguished after storage. No scale mismatch was found. No correction rerun was needed.

Free Colab CPU compared separate streaming and batch implementations on continuous December 2023 and January 2024 BTC and ETH hourly bars. Six numeric features matched within tolerance. All 224 confirmations, one unwind flag and 631 crowding flags matched exactly, including truncated-history checks. The fixture uses Wilder ATR(14), starts by tracking a high, and records the extremum and confirmation separately. It restarts on the bar after confirmation. Archived delayed funding and premium features are supplied inputs. This test covers the implemented fixture only. Repeat for both final bar sizes and all future setups when implemented.

## Trial policy and stop

The [Phase 5H ledger](../phase5h/registry.csv) contains 843 entries including reserved slots. The earlier 228 figure is the Phase 5C subtotal. No new performance trial or historical backtest rerun was made. The Stage A runner requires 20,000 random shuffles plus the identity, rejects smaller null arrays and uses plus-one p-values with cumulative Holm correction. Future code must reserve each trial and rerun before scoring. The archived Phase 5C notebook remains unchanged for provenance. Twelve new trials would bring this registry to 855 if no others intervene.

## Reproduction

Open the embedded notebook in a free Colab CPU runtime and run all cells. It verifies the input bundle, requires no Drive mount and downloads six outputs including runtime.json. The local input builders use the parent research requirements plus requests. From this directory, acquire.py enumerates Binance objects and reads the Phase 3 receipts in Downloads. duplicates.py checks the downloaded archives. pack.py reads only the needed historical columns from the original Phase 5C and Phase 3 archives and Phase 5G hourly candles. build.py creates the notebook. Preserve the embedded snapshot because providers can revise files. test_stage.py checks boundaries and registry guards locally. verify.py checks the downloaded hourly values against the Phase 5C ZIP after placing the six outputs here. Unit checks and data preparation were local. The coverage and swing comparison ran on Colab CPU.

No live model or forward-test data was used. Stage B and Stage E await approval.
