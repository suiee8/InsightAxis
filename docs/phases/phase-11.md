# Phase 11 — App evidence and real-data acceptance

This report records the original 400-candle acceptance. The [full-history follow-up](phase-11-full-history.md) records the current default evidence views and matched benchmark comparisons.

The final holdout is sealed. The 21 registered configurations remain Unvalidated, with no nomination. This phase seeded the existing application replay engine from verified Binance archives and exercised the app in headless Chromium.

| Section | Current status | Local commits |
| --- | --- | --- |
| 11.0 Audit | Done. Sources, missing panels and scope recorded. | [Audit](phase-11-audit.md), `de43ba2` |
| 11.1 Data foundation | Done for the bounded archive and Data Health inventory. | `571d8a7`, `bd0f58e` |
| 11.2 Shared statistics | Market-scoped replay and paper implemented. Full multidimensional backtest and benchmark query unification remains open. | `e79b632`, `571d8a7` |
| 11.3 Paper logging | Persistence, restart recovery, labelled cached bars and clocks implemented. Prospective exchange behavior remains unverified. | `6d4aac2`, `5a6f1a9`, `17252b4`, `d243fe8` |
| 11.4 Descriptive enrichment | BTC regime, cached-close snapshot and level hit summaries implemented. Per-engine SignalObject, broad market-state fields and MAE/MFE remain open. | `8602be5`, `571d8a7`, `d243fe8` |
| 11.5 Page integration | All eight surfaces have archive coverage or shared evidence. Collection tagging and notes, matched benchmark comparisons and some page-specific enrichments remain open. | `71f2e1d`, `bd0f58e`, `d243fe8` |
| 11.6 Real-data acceptance | Eight screenshots and eight evidence-ready timings under 2 seconds. Cloud measurements only. | See below |

## Stored data and seed

Used the recovered cloud copy at `<recovery-root>` and its existing source-checksum report. The source-scan SHA-256 is `b777336f58c7323daa9181dd94cc872d74812860e058ceb7d76dfe00d5432950`. The original Windows import was outside this workspace. No ZIP reimport or full Phase 10 audit was performed. The derived read-only store `data/phase11-archive/history.duckdb` has SHA-256 `e4a8c0811f6824ee1fc4c1d725f945302055256cbe7209065b5cf5554ab68f42`. Its per-file Parquet checksums bind the derived copy. Data Health shows 32 stored candle series, including four hourly series outside bounded replay.

The 12 spot markets are BTC, ETH, BNB, XRP, SOL, ADA, DOGE, TRX, LINK, LTC, BCH and AVAX against USDT. Two additional USD-M markets are BTC and ETH. Each of the 28 jobs used exactly 400 closed, continuous candles on 4h or 1d through the exclusive 1 March 2025 UTC archive boundary. The application requires the source ZIP checksum receipt, format 2, matching Parquet SHA-256, absence of critical candle flags and exact candle continuity. Four-hour jobs also verified their own 367-bar daily context. The 4h and daily sources exclude all 1h data by construction, including the four frozen A1 partitions. The archive boundary precedes the 10 March 2025 UTC registered holdout start. The replay refuses missing or incompatible receipts, and a failed gate never falls through to a live provider.

`scripts/evidence/phase11_seed.py` queued jobs serially, one symbol and one interval at a time, on the production Next worker. The 28 completed jobs took a combined 52.117 seconds. Per job they took 1.754–2.436 seconds. Peak combined API and web process RSS sampled every 0.4 seconds was 589.08 MiB. This is a process-tree observation on the cloud machine. Intel i5 and Windows performance remain unmeasured.

Replay source commit `571d8a76b5f3bad56ef9f508300f4485b1b9c849` ([original ID unavailable](../provenance-commit-map.md#originals-without-a-rewritten-counterpart)), fingerprint `31d9c93011551bf2`, bootstrap seed `104729`. The app uses its existing ledger-plan resolution and stop-first policy, a 10 bp fee and 2 bp slippage per side at 1×, and both contributions scaled at 2× and 3×. Perpetual funding is omitted in this application replay, unlike the Phase 10 protocol calculation. The export records per-job cost settings, timings, memory, run ID, code and data SHA-256, submitted-decision hash, primary and higher timeframe receipt manifests and resolution endpoints. `replay-runs.jsonl` SHA-256 is `ecbafdbcb568a035217a59209efabdb06bdc57eb3dfabc297d13412413a4ef3b`. `replay-summary.csv` flattens the 84 scope-by-cost rows. The isolated SQLite ledger is `data/phase11-seeded/ledger.sqlite`. After service restart the runner recognized all 28 completed run IDs and launched zero jobs. An interrupted in-flight job can start again for that scope.

## Paper clock and restart

Enable tracking from the shared evidence panel at a continuously traded market and selected interval. The server worker checks for due markets every 15 seconds. It stores an engine-only verdict for the latest eligible close, including a no-plan verdict. The lease expires if a process exits. A stable per-bar verdict ID lets the worker reuse a saved verdict after restart.

Laptop sleep and server downtime leave gaps. After the next successful observation, the worker records up to 200 earlier missed closed bars already in the post-holdout live cache as `catch_up` observations. SQLite preserves the records and cursor. Any interval outside the cached set remains a missing interval. Catch-up observations have no retrospective verdict or position and never contribute to the 100 resolved live trades. Paper logging, outcome resolution and a usable rate require ongoing live data and runtime. The Dashboard shows resolved and open counts, elapsed time while enabled, a time estimate when a resolution rate exists, and drift readiness. The acceptance ledger has zero live positions and no rate or drift estimate.

## Real-data screenshots and performance

One fresh Chromium browser context per surface against the production build and the same stored Binance runs. Times are from navigation to DOMContentLoaded and until the actual server-provided evidence count appeared. Browser acceptance verified a USD-M ETH market switch on Evidence. Exchange connections, paid AI providers and external requests were disabled for this run. Analyze is the verdict surface on Dashboard.

| Surface | DOM | Evidence ready | Capture |
| --- | ---: | ---: | --- |
| Dashboard | 82 ms | 780 ms | `dashboard.png` |
| Atlas | 125 ms | 570 ms | `atlas.png` |
| Analyze | 124 ms | 539 ms | `analyze.png` |
| Collection | 53 ms | 472 ms | `collection.png` |
| Backtest | 96 ms | 519 ms | `backtest.png` |
| AI Models | 123 ms | 512 ms | `ai-models.png` |
| Evidence | 49 ms | 449 ms | `evidence.png` |
| Data Health | 92 ms | 473 ms | `data-health.png` |

The initial Analyze timing was 2,151 ms. The final build shares concurrent requests between Dashboard and Analyze and passed the two-second check. These are evidence-ready timings on localhost. Live chart load, external data delivery, market/provider uptime and an Intel i5 remain unverified.

| Surface | Remaining empty or insufficient panels |
| --- | --- |
| Dashboard and Atlas | Live chart, watchlist quotes, market listings and heatmap need an enabled exchange feed. Historical evidence is visible, and the live paper counter shows 0 of 100. |
| Analyze | The live verdict, its setup-specific comparison and AI writeup require a current verified feed and an explicit Analyze action. Historical context and its sample count load independently. |
| Collection | No live positions, saved verdicts or user collections exist in the isolated acceptance ledger. The seeded replay and forward counts are visible. |
| Backtest | The manual strategy result is empty before the user runs it. Saved bounded engine runs are under Analyst Engine Replay. All statistical intervals in the bounded out-of-sample replays are below the 30-trade sample gate. |
| AI Models | There are zero configured providers, verdict writeups or provider trials. Engine replay is visible. Model comparison depends on prospective observations. |
| Evidence | The frozen A1 result table and seeded replay are visible. The held-out trust criteria await an approved holdout record. Live paper remains at 0 of 100. |
| Data Health | Archive inventory and known gaps are visible. Historic aggregate-trade volume reconciliation remains outstanding. |

The browser shows all real out-of-sample counts and the available exposure and regime information. See [EVIDENCE.md](../EVIDENCE.md#phase-11-bounded-application-replay) for the conclusion and sample counts.

## Verification

| Test | Result |
| --- | --- |
| `test_real_evidence_pages_use_shared_stats_contract` | Passed. Browser compares each panel's replay count and paper clock with the typed stats response and verifies the insufficiency message and Data Health count. |
| `test_typed_stats_contract_separates_paper_and_pre_holdout_replay` | Passed. Replay rows change replay stats and add zero to paper. Unverified candidates and boundary rows are ignored. |
| `test_phase11_holdout_cutoff_refuses_before_opening_database`, `test_phase11_job_refuses_holdout_candles_before_any_engine_store_call`, `test_historical_fetch_and_resolution_never_request_holdout`, `test_paper_warmup_rejects_reads_into_the_holdout` | Passed. Archive, browser-worker, resolution and live warmup cutoff paths reject the sealed interval. |
| `test_unverified_archive_windows_are_refused_with_receipt_and_checksum_reasons` | Passed. Missing receipt, unverified source ZIP and tampered Parquet each produce a specific reason. |
| `test_catchup_persists_across_restart_and_never_counts_as_a_live_trade` | Passed. Reopening SQLite finds the labelled observation and the paper count stays zero. |
| `test_each_holdout_condition_is_required`, `test_forward_requires_one_hundred_comparable_live_outcomes_inside_holdout_interval` | Passed. Required holdout boundaries and the prospective requirement are enforced by the unchanged trust gate. |

The targeted Python run passed 76 tests. A follow-up passed 40 API route and stats checks after the drift response and archive selector were added. Web replay and scheduler suites passed 10 tests. The historical fixture acceptance belongs to commit `159ac9b` ([original ID unavailable](../provenance-commit-map.md#originals-without-a-rewritten-counterpart)). The current screenshot evidence comes from the stored archive and the real seeded ledger.

## Run on a configured machine

Point `IA_EVIDENCE_DIR` at a format-2 root containing `history.duckdb` and its `parquet` directory. The default `IA_EVIDENCE_END=2025-03-01` uses a complete pre-holdout month boundary. Keep the application ledger in a writable `IA_DATA_DIR`. The recovered-cloud projection is optional for an installation with the original format-2 store.

For the production browser check, build Next using the API URL for your test instance. Start the API, start the production web server with `IA_INTERNAL_API_URL` and its shared token configuration, and use `IA_CODE_COMMIT` for the exact checked-out revision. On Linux, run `scripts/evidence/phase11_seed.py --help` for the serial seed command and its process IDs. Run `node scripts/e2e/phase11-real.mjs <output-directory>` against the seeded site with Chromium installed. Normal app archive selection is under Evidence. The per-market job can also be queued from the panel.

For Docker, mount the evidence root into the API service as a read-only directory and set `IA_EVIDENCE_DIR` to that in-container path. The archive can be kept outside the application data volume, so restarting the app leaves the archive and the app ledger independent.

## Docker rebuild

One final Compose rebuild produced both the API and web images. The cloud build mounted the host's CA bundle as a temporary BuildKit secret for dependency downloads, with TLS verification enabled. A separate no-build smoke passed API health, the production Evidence page, the authenticated stats proxy and the explicit missing-archive state on a fresh Compose volume. The real-data browser timing and screenshots used the production standalone app and the seeded archive described above.
