# InsightAxis implementation audit

The audit checked the Phase 10 brief against the trial register, recorded results, application code and verification ledger. It also reviewed the prior phase reports and ran repository-wide static checks and targeted regression tests. Existing live and browser measurements are identified as prior evidence.

| Phase | Audit outcome | Open evidence or limits |
| --- | --- | --- |
| 1 | Recorded shell, chart and initial API checks | ARM64 Docker remains unverified |
| 2 | Recorded provider, buffering, reconnect and DuckDB checks | Current live provider coverage was outside the targeted regression run |
| 3 | Recorded indicator reference tests and browser drawing checks | Unchanged package suites retain their prior results |
| 4 | Recorded pattern fixtures and browser overlay checks | Pattern rules characterize price structure. Trading expectancy needs separate evidence |
| 5 | Recorded Elliott Wave fixtures, live Binance spot order-book comparison and schema fix | Order-book history is unavailable. The Phase 10 historical trade reconciliation covers the sample listed below |
| 6 | Recorded AI controls, traceability and mock provider checks | Live third-party model compatibility remains unverified |
| 7 | Ledger and backtest checked again after the audit changes | Real Web Push and Telegram delivery remain unverified |
| 8 | Current static and dependency scans passed. Prior accessibility and latency results are in the phase report | Screen-reader behavior and performance on other machines remain unverified |
| 9 | Prior replay and chart checks reviewed. The changed replay path passed its targeted suite | Large-history timing evidence remains synthetic. No real market replay was repeated |
| 10.1 | Official Binance archives imported and audited in a separate local store | Aggregate trade history is a sample. USD-M liquidation snapshots and exact Windows data provenance are unavailable |
| 10.2 | Protocol, runner, metrics and 21 fingerprints match the frozen revision | No change to the registered experiment |
| 10.3 | Recovered outputs and input snapshot checked against the frozen metadata; reported results nominate no configuration | Artifact consistency is verified, but no fresh numerical reproduction was run. Original raw ZIPs and strategy-run access log remain unavailable; source integrity blocks a valid rerun |
| 10.4 | Sizing controls and bootstrap estimates have fixture evidence | No live risk performance or execution claim |
| 10.5 | Trust gating and after-cost paper resolution checked with fixtures | No approved holdout and no qualifying live forward sample |
| 10.6 | Mandatory revision capture, regression fixture, feed checks and evidence report reviewed | The feed check depends on available session schedules. Legacy run records can lack provenance |

The audit fixes make winning-only backtests JSON-safe, reject misspelled strategy parameters, require a Git revision on new app runs, and make paper resolution use only candles observed through the exit. The resolver prioritizes the least recently checked rows so old plans get a turn. The empty `apps/api/1.8` file and local generated caches were removed.

## Archive verification

This is a new import of official Binance archives, separate from the original Windows workspace. The window is 2021-10-01 through 2025-02-28 UTC. It includes complete calendar months before the sealed period and leaves out the last nine days of validation. It produced no strategy runs and did not access the final holdout.

The first audit used receipt format 1 and wrote 3,831 checksum-verified archives to DuckDB and Parquet under `data/evidence-audit`. The audit JSON is `data/evidence-audit/import-audit.json`. The manifest hashes below are SHA-256 over sorted `archive key<TAB>source ZIP SHA-256<LF>` records. The original benchmark placed its input hash in the [development report](phase-10-results.md).

| Dataset | Verified archives | Rows | Archive manifest SHA-256 |
| --- | ---: | ---: | --- |
| Klines | 1,312 | 241,916 | `7452ccfe9011e042eaf9f1b0211acb2247921e8d3d41dad087e6c6afc8e8fe75` |
| Funding rates | 82 | 7,440 | `bc8f4862a1a1994ff89682b21d757aac4feaf8b0302a166ab393ff096abd5997` |
| Futures metrics | 2,433 | 699,714 | `d8c59f4f4cd655e445af61725a98dce1ad8f5d501e9a138b7587e0e24c7edab3` |
| Aggregate trades | 4 | 8,220,221 | `4a390c02f52ae3a850574be75c1cde40027cbcf6ccb81c3486dab0ae566a4b87` |

- Klines cover BTCUSDT and ETHUSDT spot and USD-M perpetuals at 1h, 4h and 1d. Spot 4h and 1d also cover BNBUSDT, XRPUSDT, SOLUSDT, ADAUSDT, DOGEUSDT, TRXUSDT, LINKUSDT, LTCUSDT, BCHUSDT and AVAXUSDT. Funding and futures metrics cover BTCUSDT and ETHUSDT USD-M perpetuals.
- The frozen receipt check rejected the newly imported data on a misaligned BTCUSDT spot 1h candle in December 2021. The reports flag four misalignments, two missing hourly spot intervals and four large price jumps. Under format 1, funding reports flagged 42 malformed rows, including 36 in partitions within the benchmark funding window. Futures metrics flag malformed rows, timestamp reversals, missing intervals and null fields. Binance returned 404 for the 61 ETHUSDT metrics days before December 2021. These are unresolved integrity and provenance issues for reproducing Phase 10.3.
- The aggregate trade import covers **2024-05-01 UTC only** for BTCUSDT and ETHUSDT spot and USD-M. All 124 complete 1h, 4h and 1d comparisons passed the declared 0.5% reconciliation tolerance against kline taker-buy and total volume. Historical CVD outside the sample remains unverified. The sample occupied 73 MiB in Parquet. Extending that sample rate over 1,247 days would take about 89 GiB, above the workspace’s available storage. Actual daily sizes vary, and the full archive remains open.
- The official Binance bucket listed no USD-M files under the daily liquidation snapshot prefix. Coin-M listings are outside the registered universe. No liquidation archives were imported. The audit database has zero receipts overlapping the holdout.


The funding parser was incorrectly rejecting valid scientific notation. Receipt format 2 accepts it and keeps precision reporting. A separate import of the same 82 official funding archives under `data/evidence-audit-v2` verified all checksums, recovered 42 rates for a total of 7,482 rows, and reported zero malformed rows. The archive manifest hash is identical to the funding hash above. Across both symbols, successive events were within one minute of the interval reported by either adjoining event. Existing format 1 stores stay available for the original audit. Current imports require a separate root.

The confirmed BTCUSDT spot archive has a 1h close timestamp 5,637 ms before the expected end of its interval. The timestamp and validation rule were preserved. The original snapshot has no spot 1h receipts, while the later source store contains the corroborated candle defects; the previous completeness gap explains why the original preflight passed. The new receipt-completeness check fails closed. The February-bounded source audit intentionally excluded the final nine validation days; it was not a full reproduction of the recovered March boundary-month inputs. These facts still block a clean independent reproduction. The original registered code and fingerprints are pinned to `0ef1337`. The parser correction was applied after the reported results, and no new strategy trial was evaluated.


## Verification and release

Ruff checked the API and evidence scripts, and ESLint checked the web source. The targeted run passed 89 API tests and 7 web tests. Seven archive import tests and eight synthetic evaluator fixtures passed. The production web build and TypeScript checks passed. The Docker API initially failed to start because its non-root user could not read the editable source install. Installing the package as a wheel fixed startup and made the source files readable for provenance. Both images built with TLS verification using a temporary CA mount, and both passed isolated startup smoke checks. npm and Python production dependency scans returned zero known vulnerabilities. Unchanged engine, indicator, pattern and Elliott Wave package suites were not re-run, unchanged since `ca3ff8e`. The recorded market-data experiment was not re-run. Its original evaluator, import code and register remain available at `0ef1337`.

The source work remains on the private Phase 10 branch. The third-party reference-template clearance in `PROGRESS.md` still applies before public release. All registered strategies remain Unvalidated. The original audit gap and the sealed holdout remain separate from application verification.
