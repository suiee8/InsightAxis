# Phase 11 full-history replay

This follows the [400-candle acceptance run](phase-11.md). The 400-candle receipts stay in the ledger with the label **bounded smoke run**. The default evidence panels and setup statistics select full-window receipts.

## Verified input and replay

The recovered cloud store has format-2 verified 4h and 1d receipts for 12 Binance spot pairs and BTC/ETH USD-M. Every replay scope is continuous from 1 October 2021 through February 2025. The first candle is included and 1 March 2025 UTC is exclusive. There are 7,482 closed 4h candles and 1,247 closed daily candles per market. This is the full verified window available in this copy. The 1–9 March 2025 pre-holdout interval has no verified candles in this store. The registered holdout starts on 10 March and remained sealed.

The archive gate checks each required month, source ZIP verification, stored Parquet hashes, critical receipt flags and candle continuity. Four-hour decisions also use the verified daily series through the same gate. The engine waits 119 bars for warm-up, keeps fingerprint `31d9c93011551bf2` and runs in BTC/ETH-first order. The ledger keeps the earlier internal 70/30 summaries for historical context. The full-window panel includes all resolved trades across the complete archive run. Fee and slippage per side are 10 bp and 2 bp at 1×, doubled and tripled in stress. USD-M funding is omitted in all three diagnostic sleeves for a matched fee and slippage comparison.

The server accepts one full-history job at a time per web process. It saves decision prefixes by atomic replacement every 128 decisions and displays committed progress. The checkpoint key includes the code revision, input hash, market, costs and receipt identities. Restart against the same source and inputs to resume. Completed run IDs persist in SQLite, and the serial seeder skips matching completed receipts. The environment used a 900 MiB V8 old-space cap, a cooperative web RSS stop at 1,250 MiB checked every eight decisions, and a 256 MB DuckDB query budget. The RSS stop is sampled and applies to the web process. Per-job peak RSS in the report is the sampled combined API and web process trees.

Set `IA_EVIDENCE_DIR` to the read-only archive root and `IA_REPLAY_CHECKPOINT_DIR` to a durable writable directory on the web server. Keep the writable API `IA_DATA_DIR` separate. With the production API and web running on Linux, launch [the serial seeder](../../scripts/evidence/phase11_seed.py) with its URL, API and web PIDs, and the exact deployed `IA_CODE_COMMIT`. Use the same command after interruption. The production web server can also queue one market from its evidence panel. For Docker, bind-mount a writable checkpoint directory into the web container and set `IA_REPLAY_CHECKPOINT_DIR` to that in-container path.

Set the seeder's `--archive`, `--ledger` and `--study-report` together to attach matched comparisons after the last seed. To attach them separately, use the following command from the repository root.

```bash
uv run --locked --project apps/api python scripts/evidence/phase11_full_statistics.py \
  --archive data/phase11-archive \
  --ledger data/phase11-full/ledger.sqlite \
  --report /tmp/phase11-full-window-statistics.json
```

Use the local archive and app-ledger paths if they differ. This helper verifies the candles used in each replay against its persisted receipt and data hash before measuring daily risk. It leaves the archived candle files, replay trades and frozen Phase 10 results intact.

## Risk accounting

- The saved market replay's R results use the existing ledger fills and costs. Full-window time exposure reports the share of primary candles intersecting a resolved trade, including its exit bar. Open-at-end plans are excluded. Candle data cannot establish a precise intrabar exposure duration.
- The paired comparison uses identical calendar days, markets, 10 bp fee and 2 bp slippage, at 1×, 2× and 3×. B0 uses the registered daily buy-and-hold implementation. B1 uses the registered EMA implementation for 4h or 1d, including its existing volatility sizing. The engine marks the saved ledger entry and exit prices at 1× entry notional and uses the same cost arithmetic as B0 and B1. This preserves strategy-specific fills and sizing. Engine spot shorts are hypothetical ledger plans. The comparison records the frozen simulation source hash and replay receipt hashes.
- Risk uses annualized daily return volatility and Sharpe with a zero risk-free rate, plus peak-to-trough drawdown. Circular, aligned seven-day bootstrap blocks give 95% intervals for risk, paired Sharpe difference and paired mean bp/day difference. Engine risk requires 30 resolved trades. Benchmark risk uses daily marks and requires 30 days. The table also shows each benchmark's actual trade count.
- The Evidence page offers an optional pool per interval after all 14 markets are present. Its equal-weight daily realized R includes days when the observed strategy was flat. The same dates are sampled across markets with one seven-day block index. Spot and USD-M on the same asset are correlated, as are different crypto pairs. Raw trade counts are coverage counts. Non-overlapping calendar block counts describe the dependence scale, and effective sample size remains uncertain.

## Other changes

Collection supports tags and notes keyed by the original verdict ID, filters for asset, timeframe, setup, outcome and source, and CSV export of the visible filtered verdicts. The collection view fetches the latest 500 records. Export includes packet hash, engine fingerprint and source provenance when recorded.

Dashboard disables live requests for unsupported chart and watchlist venues and gives the configuration value. Analyze shows the same disabled state. [Local live acceptance](../LIVE-ACCEPTANCE.md) covers the chart, watchlist, Analyze, paper tracking, restart and sleep.

The targeted API run passed 116 tests. The web replay and paper scheduler suites passed 10, and the agent replay suite passed 12, including equivalence of resumed and uninterrupted decision prefixes. [Earlier acceptance](phase-11.md) records the underlying holdout and trust-gate checks.

## Execution and verification

The serial replay finished all 28 jobs from code `ecf3eb3`. Jobs took 21m 50.238s in total. Four-hour jobs took 81.311–87.735 s each. Daily jobs took 8.708–10.662 s each. The largest sampled combined API and web RSS was 635.0 MiB. New services loaded the same SQLite ledger, and the seeder reused all 28 completed runs without enqueueing work. A targeted engine test verified equivalence after an in-progress decision prefix. A laptop sleep or hard shutdown was outside the measured run.

The matched study for all 28 scopes used code `82f514b`. Each timeframe’s pool includes all 14 market scopes. The exact evidence export includes `seed-jobs.csv` for job times and peaks, `market-risk.csv` for 1×/2×/3× per-scope Engine/B0/B1 risk, and `full-window-statistics.json` and `replay-runs.jsonl` for the study and replay receipts. The study SHA-256 is `390cc9612fafd3eb369e6df5be92321deb3b0d8c718ae0de8749d4e34fdd5ba6`. The replay export SHA-256 is `aa45a0bbdc05fb9971075edad01c2f9d821733f637465874d151022e3571b76a`. The scoped risk conclusions and pooled intervals are in [EVIDENCE.md](../EVIDENCE.md#phase-11-full-history-follow-up).

The real-data capture used the production build with live connections disabled. These are localhost measurements from navigation until the actual evidence count appeared. The browser verified matching API counts, the B0/B1 comparison on the three requested surfaces, the live-off notices, archive market selection and the optional pool.

| Surface | Evidence ready | Capture and remaining gaps |
| --- | ---: | --- |
| Dashboard | 792 ms | `dashboard.png`. Live chart and watchlist quotes are disabled. The matched comparison is present. The live counter is 0 of 100. |
| Analyze | 1,889 ms | `analyze.png`. Live verdict and current setup context need an enabled feed. The historical matched comparison is present. |
| Collection | 420 ms | `collection.png`. No prospective verdicts or saved analyses were present in the acceptance ledger. The export requires at least one matching row. Annotation persistence and provenance preservation passed the API test. |
| Backtest | 495 ms | `backtest.png`. Manual strategy results require a user-run test. The saved engine and B0/B1 comparisons are present. |
| AI Models | 503 ms | `ai-models.png`. Provider and usage panels remain empty because the run used no AI providers. |
| Evidence | 444 ms | `evidence.png`. Matched and pooled evidence is populated. Final holdout and forward results are absent. |
| Data Health | 474 ms | `data-health.png`. The verified coverage ends on 1 March. Aggregate-trade reconciliation and the known incomplete metrics inputs remain outstanding. |
| Atlas | 505 ms | `atlas.png`. Historical evidence is visible. Current market listings and the heatmap need live feeds. |

The incremental receipt-idempotence check passed 19 affected API tests after the first targeted run. Ruff, targeted ESLint, web typecheck and the production builds passed. Git inspection confirmed the Phase 10 protocol, trial register, attempts, benchmark simulator and trust-gate source match the prior registered source. Live exchanges, laptop RAM and real sleep/catch-up remain local acceptance items. [Live acceptance checklist](../LIVE-ACCEPTANCE.md)
