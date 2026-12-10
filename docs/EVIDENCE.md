# InsightAxis evidence report

**Edge status is Unvalidated.** The active app covers BTC and ETH spot and gold and silver USDT perpetuals. The historical studies below retain their original universes and dates. See the [four-asset experiment](FOUR-ASSET-CALIBRATION-RESULTS.md) for its result and the [verification ledger](../PROGRESS.md#verification-ledger) for the current app checks.

## Phase 12 local replay and collection

Phase 12 uses the published full-history replay engine at revision
`e8f57a14d9351de751458beaff69e17261488bdd`, fingerprint `31d9c93011551bf2`.
The replay input window is 1 October 2021 through 1 March 2025 UTC, end exclusive.
Every run requires the original format-2 receipt, ZIP verification, Parquet digest,
continuity and OHLCV checks. Both the 4h input and its daily reference use that gate.
The archive reader runs in read-only mode with a cutoff before the sealed holdout.

The base costs are 10 bp fee and 2 bp slippage per side. The 2× and 3×
stress panels reprice the same saved trade records. They omit USD-M funding as in
Phase 11. Collection marks a projected or recorded round trip above 0.5R
cost-dominated for display. That label has no effect on a decision.

The Collection page uses separate live paper, replay and backtest populations.
The replay table and CSV carry the recorded scope, window, engine, and source
receipts. Breakdowns below 30 resolved observations show counts. Group
comparisons, cost sensitivities and pooled output are exploratory, not tested.
The forward collection is opt-in, and the trust requirements still depend on
an approved final holdout record.

The headline benchmarks use the Phase 10 A1 report with SHA-256
`daff0a7b564e4b9a5f0b05dc3cffcaa844fb544f4497ff49222523e44f75ae89`.
The local materializer checks that digest and that compounding each saved series
reconciles with its published net return. It uses the 297 validation-day returns
to derive a descriptive seven-day circular-block Sharpe interval and equity curve.
Trade-level mean-R intervals remain the published intervals. The original
report did not record the new Sharpe intervals and did not provide exposure.

### Measurements in this checkout

The receipt-gated batch saved 28 scopes across 14 Binance markets, with 11,720
resolved trades at 4h and 1,623 at 1d. The recorded job durations total 36 min
26 s across the initial and resumed sessions. The sampled peak resident memory
for the local replay worker and API together was 680.4 MiB. No scope failed.

The matched pools use 1,247 calendar days and contain 178 non-overlapping
seven-day blocks each. Reported intervals use a circular-block bootstrap.
These pooled replay results are exploratory, not tested. Correlated markets
and overlapping positions make the effective sample size uncertain.

| Replayed interval | Trades | 1× annualized Sharpe (95% CI) | 2× (95% CI) | 3× (95% CI) |
| --- | ---: | ---: | ---: | ---: |
| 4h | 11,720 | −3.647 [−5.126, −2.195] | −7.207 [−8.828, −5.612] | −10.554 [−12.267, −8.917] |
| 1d | 1,623 | −0.642 [−1.946, 0.507] | −1.197 [−2.496, −0.002] | −1.750 [−3.057, −0.513] |

The selected Benchmark Sharpe intervals below use the 297 daily returns in the
verified A1 report. The fingerprints identify the published configurations.

| Benchmark | Fingerprint | Trades | Annualized Sharpe (95% CI) |
| --- | --- | ---: | ---: |
| B0-1d | `5371465db8e18030` | 14 | 0.899 [−1.408, 3.245] |
| B1-DON-4h | `b90ec643560c0c3c` | 352 | 0.977 [−1.460, 3.145] |
| B2-EW-1d | `f814d602306551e4` | 126 | 1.274 [−1.220, 3.590] |
| B3-1d | `cc56ed669f9c4047` | 344 | −0.696 [−2.938, 1.585] |
| H6-1d | `d6c6dedbeaf3734d` | 228 | 0.549 [−2.245, 2.971] |

B1 and B2 are ranked here by recorded validation net return. This ranking is
exploratory, not tested. The registered B1 comparator remains B1-EMA-4h.

The deployment had one resolved Live paper trade and zero open positions, with
no active paper watches, no provider model activity and no eligible saved Backtest
runs. The ETH/USDT 4h exchange cache advanced to the 29 November 2026 16:00 UTC
close. The replay and benchmark samples contribute zero trades to the holdout gate.

In a local Edge run against the running production build, Collection showed its
first stored trade row in 1.070 s and Evidence showed the saved replay, benchmarks
and pool in 0.520 s. A first Collection visit immediately after restarting the
server took 3.274 s.

### Local worker and restart

The Phase 12 runtime, checkpoints and precomputed statistics stay under the
ignored `data/phase12/` directory. The replay run and trade records are in the
local `data/ledger.sqlite`. The `IA_PHASE12_REPLAY` flag defaults to enabled
in local development. Set it to `0` to disable the queue. The local worker
uses loopback port 3012 and the API uses 8012. `IA_PHASE12_WORKER_URL` can
point the web app at another loopback port for the same prepared worker.
`IA_PHASE12_DIR` is the runtime path for the precomputed statistics. The
repository's `npm run dev` launcher supplies it and uses the Phase 12 API
when the prepared service is running.

From the current checkout, verify that the pinned source revision is available
locally, then prepare and build the runtime. Pass the verified archive and
optional checksum-matching A1 report as local paths.

```powershell
python scripts/phase12_prepare.py
uv sync --locked --project data/phase12/engine/apps/api
$env:NEXT_PUBLIC_API_URL = 'http://localhost:8012'
$env:NEXT_PUBLIC_RELAY_WS_URL = 'ws://localhost:8012'
Push-Location data/phase12/engine
npm ci
npm run build
node scripts/stage-standalone.mjs
Pop-Location
& ./scripts/phase12-local.ps1 -Archive '<verified archive root>' -BenchmarkReport '<Phase 10 A1 results.json>'
npm run dev
```

Run `scripts/phase12_seed.py` with the prepared Python executable, the pinned
revision as `--commit`, and the API and worker listener PIDs as `--pids`.
The runner serializes jobs, reuses compatible saved runs and resumes matching
checkpoints. Estimates start from the prior recorded Phase 11 timings and use
local completion samples as the batch progresses. The materializer refreshes
post-holdout public candles for the archive market list, and the running web app
requests recent closes for the visible workspace's persisted watchlist.

**All 21 configurations are Unvalidated.** Phase 10.3 nominated no configuration. The final holdout remains sealed. InsightAxis is a charting and analysis aid. Its signals have no validated trading edge, and the app labels unvalidated verdicts and position-size suggestions “Unvalidated: paper trading only”.

The historical Windows results are labeled **“run on invalid data, not evidence.”** The approved A1 rerun reproduced the original train and validation payloads for all 21 configurations exactly: per-trial metrics, daily nominal returns, purged-train returns, and aggregate selection results. It did not produce or reproduce holdout results, recreate the original Windows execution environment, or recover the original raw ZIP set or strategy-run access log. This reproduction does not validate an edge: the original snapshot omitted 84 expected SPOT 1h receipts, and the final holdout remains sealed.

The release history omits private template and machine-local material. Original experiment commit IDs and artifact hashes below identify the recorded private runs. A historical commit ID may require the maintainer's original audit mirror. Published metrics and study status are preserved here.

## A1 rerun

Run `phase10-a1-rerun-2026-11-28` completed once for each of the same 21 fingerprints. All per-trial metrics, daily nominal returns, purged-train returns, and aggregate selection results match the historical outputs exactly. No holdout results were run or reproduced. The input SHA-256 also matches: `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9`. The four frozen SPOT 1h exclusions are not consumed by any of the 21 strategy inputs.

The strategy calculation sources match original commit `e40364731c987648ccef66851422862d39cb8ed4`. The actual rerun harness commit is `2240d5271f8c4c6010167261a65b5574bbb8003c`, with evaluation-code SHA-256 `f9ec60c198538ff9f46369557eff63af2653b5822a8edc985a5c47236b9e8e08`. A1 protocol commit `6bd6e55f34ea784379192f99219a5259b6d22bd7` and its SHA-256 `d57d1933cdc16b776ce391674a9c8bba7a70fc593bb3a842a65b45e61030a3de` are recorded separately from the original frozen fingerprint identity. The rerun uses seed `104729`; its provenance sidecar and outputs are in `<evidence-root>\phase10-a1-rerun-2026-11-28\`. The [recovery report](phases/phase-10-recovery.md#phase-10-a1-rerun) contains the side-by-side table, DSR sensitivity, PBO, audit results, and output hashes.

No result was selected between the historical and rerun outputs. Their exact match means there was no metric difference to attribute to data, calculation code, or nondeterminism. The historical results remain invalid as evidence; the rerun is still development/validation-only and all strategies remain Unvalidated.

## What was tested

The preregistered experiment used Binance archives for 14 instruments across 12 assets, with a warmup beginning in October 2021. Training ran from 1 October 2022 through 16 May 2024 UTC. Validation ran from 17 May 2024 through 9 March 2025 UTC. The sealed holdout starts on 10 March 2025 UTC. The run declared **21 trials** and used 21 valid estimates to freeze the DSR daily Sharpe variance. Code commit `e40364731c987648ccef66851422862d39cb8ed4` and pre-holdout input SHA-256 `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` are from the supplied run. The tracked [protocol](EVIDENCE-PROTOCOL.md) and [trial register](EVIDENCE-TRIALS.csv) define the fixed configurations, fills, costs, splits and statistics.

B0 was buy-and-hold. B1 comprised Donchian breakouts and EMA crossovers on 4h and 1d. B2 used equal-weight and inverse-volatility daily spot momentum. B3 was the original engine on 4h and 1d. The H variants applied one change at a time on those two timeframes. H1 screened for cost, H2 for ATR stop distance, H3 for higher-timeframe alignment, H4 for ADX regime, H5 for confluence and H6 used a trailing stop. Validation costs were 10 bp fee and 2 bp adverse slippage per side, plus the registered historical perpetual funding model.

## Results and trust status

The table below preserves the historical values (**run on invalid data, not evidence**); the A1 rerun matched the listed train and validation results exactly. Validation columns include maximum drawdown, annualised volatility and Sharpe. Benchmark columns are 95% paired daily return intervals in basis points per day. DSR values here use N=21; DSR sensitivity at N=42 and train/validation values for both trial counts are in the [recovery report](phases/phase-10-recovery.md#phase-10-a1-rerun). PBO refers to the family's training splits. The [full train and validation table](phases/phase-10-results.md) includes fingerprints, trade counts, win rates, drawdowns, volatility and Sharpe.

| Configuration | Train net % | Validation net % | Validation max drawdown % | Validation annualised vol % | Validation Sharpe | Validation mean R (95% CI) | vs B0 (95% CI) | vs B1 (95% CI) | DSR (N=21) | PBO | Edge status |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | ---: | --- |
| B0-1d | 138.815 | 35.862 | 34.036 | 65.940 | 0.899 | 0.359 — | [0.000, 0.000] | [-22.570, 53.937] | 0.201 | — | Unvalidated |
| B1-DON-4h | 20.025 | 3.858 | 2.697 | 4.882 | 0.977 | 0.165 [-0.143, 0.518] | [-52.181, 22.712] | [-0.773, 2.246] | 0.217 | 0.429 | Unvalidated |
| B1-DON-1d | 14.481 | 2.883 | 5.905 | 7.270 | 0.517 | 0.160 [-0.606, 1.241] | [-52.590, 20.136] | [-3.788, 5.008] | 0.125 | 0.429 | Unvalidated |
| B1-EMA-4h | 14.678 | 1.954 | 2.345 | 3.568 | 0.684 | 0.135 [-0.191, 0.484] | [-53.937, 22.570] | [0.000, 0.000] | 0.145 | 0.429 | Unvalidated |
| B1-EMA-1d | 10.270 | 2.758 | 3.339 | 5.000 | 0.694 | 0.351 [-0.626, 1.898] | [-53.872, 21.455] | [-2.944, 3.870] | 0.163 | 0.429 | Unvalidated |
| B2-EW-1d | 304.760 | 70.434 | 37.088 | 70.988 | 1.274 | 0.221 [-0.004, 0.466] | [-8.300, 25.437] | [-20.683, 70.550] | 0.307 | 0.914 | Unvalidated |
| B2-IV-1d | 272.113 | 69.992 | 38.312 | 67.975 | 1.296 | 0.200 [-0.003, 0.426] | [-11.546, 27.181] | [-18.234, 66.837] | 0.314 | 0.914 | Unvalidated |
| B3-4h | -51.525 | -22.020 | 24.609 | 23.306 | -1.195 | -0.097 [-0.222, 0.029] | [-58.679, 10.609] | [-20.622, 4.957] | 0.004 | 0.000 | Unvalidated |
| B3-1d | 2.871 | -12.877 | 21.425 | 21.120 | -0.696 | -0.137 [-0.370, 0.091] | [-53.393, 11.506] | [-16.036, 7.542] | 0.011 | 0.000 | Unvalidated |
| H1-4h | -46.039 | -19.933 | 23.924 | 23.055 | -1.070 | -0.077 [-0.212, 0.050] | [-57.501, 11.368] | [-19.660, 5.601] | 0.005 | 0.000 | Unvalidated |
| H1-1d | 2.871 | -12.723 | 21.265 | 21.104 | -0.687 | -0.130 [-0.365, 0.098] | [-53.314, 11.584] | [-15.965, 7.553] | 0.012 | 0.000 | Unvalidated |
| H2-4h | -21.592 | -21.158 | 22.691 | 19.112 | -1.432 | -0.105 [-0.239, 0.030] | [-58.971, 11.669] | [-17.973, 1.711] | 0.002 | 0.000 | Unvalidated |
| H2-1d | 11.649 | -15.657 | 16.444 | 15.819 | -1.244 | -0.180 [-0.444, 0.067] | [-55.963, 10.611] | [-14.743, 2.663] | 0.003 | 0.000 | Unvalidated |
| H3-4h | -37.413 | -13.186 | 19.124 | 19.633 | -0.787 | -0.105 [-0.246, 0.028] | [-56.653, 15.567] | [-15.853, 6.918] | 0.010 | 0.000 | Unvalidated |
| H3-1d | -10.260 | -14.659 | 18.480 | 19.296 | -0.913 | -0.162 [-0.409, 0.068] | [-55.179, 11.594] | [-16.016, 5.735] | 0.007 | 0.000 | Unvalidated |
| H4-4h | -28.805 | -16.080 | 18.745 | 16.766 | -1.201 | -0.091 [-0.269, 0.082] | [-59.425, 15.406] | [-15.385, 3.781] | 0.004 | 0.000 | Unvalidated |
| H4-1d | 4.201 | 3.151 | 9.886 | 15.243 | 0.326 | -0.050 [-0.352, 0.210] | [-50.397, 19.311] | [-7.450, 10.214] | 0.087 | 0.000 | Unvalidated |
| H5-4h | -51.525 | -22.020 | 24.609 | 23.306 | -1.195 | -0.097 [-0.222, 0.029] | [-58.679, 10.609] | [-20.622, 4.957] | 0.004 | 0.000 | Unvalidated |
| H5-1d | 2.871 | -12.877 | 21.425 | 21.120 | -0.696 | -0.137 [-0.370, 0.091] | [-53.393, 11.506] | [-16.036, 7.542] | 0.011 | 0.000 | Unvalidated |
| H6-4h | -29.338 | 2.358 | 18.113 | 31.355 | 0.244 | 0.066 [-0.186, 0.354] | [-44.706, 16.313] | [-13.528, 18.183] | 0.074 | 0.000 | Unvalidated |
| H6-1d | 35.336 | 10.334 | 20.327 | 30.370 | 0.549 | 0.591 [-0.522, 2.314] | [-41.576, 15.535] | [-15.850, 25.275] | 0.124 | 0.000 | Unvalidated |

Annualised volatility is the sample standard deviation of archived daily nominal returns multiplied by √365; it was calculated from the saved outputs, not by rerunning strategies. Average market exposure was not recorded and cannot be recovered from the aggregate outputs. Future runs must persist average market exposure and trade counts.

The train-selected comparator was `B1-EMA-4h`. Both B2 variants had higher realized validation net returns than both baselines, while every paired confidence interval against a distinct reference included zero. Every available validation mean-R interval included zero. B0 has no trade-level interval because it opens all trades on one day per split. Joint selection PBO was 2/70 (2.86%), with zero undefined scores. B1 family PBO was 30/70, B2 was 64/70, and the engine family was 0/70. The largest validation DSR was 0.314 for `B2-IV-1d` at N=21 (0.232 at N=42). None met the predeclared nomination rule.

The train window (1 October 2022–16 May 2024) and validation window (17 May 2024–9 March 2025) were both net-bull by full-window BTC close return: +237.81% and +20.46%, respectively. Neither includes a sustained bear market, and validation is under one year (297 days), making Sharpe estimates highly uncertain. The protocol's rolling 60-day BTC regime still varies within each window. The fixed long-listed universe creates survivorship bias for B0 and B2. H5 removed zero trades on both timeframes and exactly matched B3 on these splits, so it is a behavioral no-op here. H1-1d removed zero train trades and two validation trades, making it nearly a no-op; both remain in the declared 21-trial count.

## Trust gate and paper monitoring

Ordinary replay, walk-forward backtesting and development validation do not change a strategy’s edge status. The replay gate requires one operator-approved, untouched holdout record for the exact configuration. It requires at least 300 trades spanning three assets and two regimes, positive after-cost mean R with a bootstrap 95% lower bound at least zero, DSR of at least 0.95 using the 21 declared trials, positive mean R at double costs, and positive expectancy in at least two-thirds of assets. The forward gate additionally requires at least 100 newly resolved, comparable live paper trades whose after-cost mean R falls inside the replay interval. The app has no such approval record.

The API accepts one local evidence JSON via `IA_APPROVED_HOLDOUT_FILE` for a future authorized run. This is an operator-attested record. The operator verifies that it matches the frozen protocol and the live strategy’s exact inputs and fills before installing it. Its schema is defined by `ApprovedHoldout` in `apps/api/src/insightaxis_api/ledger/edge.py`. Keep the approval reference and original holdout artifacts with the record. The API has no route that opens the sealed dataset or promotes an ordinary replay to approved evidence.

Live verdicts are recorded by the existing ledger. Eligible engine-only plans can enroll prospectively when the paper risk budget permits. One open paper position per market is allowed, and the resolver charges the same fee and slippage basis as the matched replay. Paper equity compounds after-cost outcomes at the initial risk weights. The ledger can compare a cohort to an earlier app replay of the same market, timeframe, underlying replay engine fingerprint and cost settings. It flags the first cumulative paper mean outside the replay mean-R interval after 30 resolved trades. Its equity interval projects the replay mean-R bounds at the recorded risk weights. Ordinary app replay uses closed chart bars and higher-timeframe history, and live analyst verdicts can also use forming prices, lower timeframes and optional data. The live configuration has its own fingerprint, so an ordinary replay fingerprint cannot validate the live analyst. An approved holdout record for the live strategy requires equivalent inputs and fills.

Position sizing defaults to 0.5% of equity per trade and is capped at 1%. The paper limits are 10% target annual volatility, 2% daily and 4% weekly realized loss, 3% open stop-risk heat and 0.75 absolute correlation. The estimate uses 30 daily returns for volatility and at least 20 matched dates for correlation. Monte Carlo risk statistics use 2,000 independent resamples of the observed net trade outcomes, preserving each trade’s modeled costs. The horizon is the sample’s trade count. Ruin means equity reaches half its starting value. For signal-only backtests without stops, entry equity defines 1R. These risk estimates do not model dependence among trades, gaps beyond a stop or unobserved tail losses.

## Reproducibility and coverage

App replay and backtest runs have a recorded run ID, data SHA-256, Git commit, code SHA-256, configuration fingerprint, cost model and random seed. Replay records include hashes for the supplied engine input, decisions and resolution candles when available. The API retains provenance at `/api/v1/ledger/run-provenance/{run_id}`. The original 10.3 runner stores its own preregistered provenance alongside the development outputs. Source checkouts resolve their Git commit automatically. For a packaged or Compose deployment, set `IA_CODE_COMMIT` to the source’s full Git SHA. New application replays and backtests require a known source revision. Older records can lack the revision.

The golden fixture uses 280 frozen synthetic daily candles and hashes 161 engine decisions, including 81 trade plans. The app blocks a new verdict if its candle input is stale or gapped. The continuous-feed check covers every returned bar and the latest expected close. Session-based feeds use the provider’s reported trading periods and look for gaps inside known regular equity sessions. Without a complete historical exchange calendar, a missing whole session cannot always be distinguished from a holiday.

The fixed, long-listed pair universe introduces survivorship bias. There is no historical order book, queue position or market impact. Simulated perpetual funding uses archived rates and the latest available 1h contract close as a notional proxy, with the protocol’s assumption for unknown intrabar fill times. The app’s ordinary replay and backtest tools model fees and slippage and omit funding. Sparse and correlated trades limit inferences. The A1 run independently reproduced the historical train/validation payloads, but the original raw ZIP collection and original strategy-run access log remain unavailable.

A separate [official archive-only audit](phases/phase-10-audit.md#archive-verification) before A1 rejected the imported dataset on a kline integrity flag, so that audit alone could not reproduce or validate the supplied results. This describes only the pre-A1 audit, not the later approved rerun: the A1 rerun used the frozen exclusions and fail-closed receipt checks and exactly reproduced the historical train/validation outputs listed above.

Coverage remains limited: 61 ETHUSDT USD-M metrics archives are missing and are outside the registered benchmark inputs; the frozen exclusions are BTCUSDT and ETHUSDT SPOT 1h for 2021-12 and 2023-03; and aggTrades-to-kline volume reconciliation was not run. The integrity-only holdout audit verified 2,176/2,176 partitions, with no price access. It found two three-slot gaps in BTCUSDT and ETHUSDT USD-M metrics on 2025-08-29, outside the registered inputs. All strategies remain Unvalidated.

The [evidence recovery report](phases/phase-10-recovery.md) inventories the recovered outputs, snapshot, receipts and hashes; independently verifies the offending Binance ZIPs against published checksums; and corroborates the timestamps and missing hour with Binance REST data. Original raw ZIPs and the strategy-run access log remain unavailable.

## Phase 11 bounded application replay

No strategy demonstrated risk-adjusted outperformance of both B0 and B1 in the approved Phase 10 A1 comparison. B2-IV-1d had an observed validation Sharpe of 1.296, above the B0 and B1 reference values of 0.899 and 0.684. Both paired 95% intervals for B2-IV-1d included zero. The Phase 11 replay does not establish a benchmark advantage. It covers different, short application windows and reports risk in R. The frozen B0 and B1 results use their original portfolio-return windows. Phase 11 launched no registered trial and opened no holdout data.

The fixed engine fingerprint `31d9c93011551bf2` completed all 28 verified Binance jobs. Results are out of sample within the bounded archive and end at 1 March 2025 UTC. Each combines a 10 bp fee and 2 bp slippage per side at 1×, with the same recorded trade set repriced at 2× and 3×. Application replay omits perpetual funding.

| Interval | Market scopes | Resolved trades across scopes | Resolved per scope | Observed time exposed per scope | BTC regime days per scope |
| --- | ---: | ---: | ---: | --- | --- |
| 4h | 14 | 153 | 6–15 | 23.8%–63.1% | 0 bull, 0 bear, 14 sideways, 0 unknown |
| 1d | 14 | 94 | 3–11 | 8.3%–75.0% | 37 bull, 0 bear, 48 sideways, 0 unknown |

The 247 trades are a coverage count across related markets and intervals. No single scope reached 30 resolved trades. Drawdown, volatility, Sharpe and its 95% interval, mean R and its 95% interval, and win rates are therefore withheld at every cost setting. Exposure is observed time across resolved-trade intervals. The BTC regime labels have no bear coverage. Further risk-adjusted comparisons have insufficient evidence.

The 61 missing ETHUSDT USD-M metrics archives are outside the registered strategy inputs and outside this replay. The four A1 hourly exclusions remain in place. Aggregate-trade volume reconciliation remains outstanding. All 21 configurations stay Unvalidated, and there is no nominee. See the [Phase 11 real-data report](phases/phase-11.md) for run provenance, the per-job export and browser measurements.

## Phase 11 full-history follow-up

**No engine scope demonstrated risk-adjusted outperformance against both matched B0 and B1 at 1×, 2× or 3× costs.** No paired 95% Sharpe intervals had positive lower bounds against both references. The same holds for the paired average daily return intervals. The only 1× scope with a higher point Sharpe than both was ETHUSDT USD-M 1d. Its engine Sharpe was 0.303 versus 0.230 for B0 and −0.351 for B1. The paired Sharpe differences had 95% intervals of [−1.385, 1.722] and [−0.630, 2.033]. At 2× costs, its point Sharpe fell below B0.

All 28 market and interval scopes passed the archive gate. The stored candles cover 1 October 2021 to 1 March 2025 UTC, end exclusive. The cloud store has no verified candles for 1–9 March 2025. No holdout records were read. The 400-candle receipts are retained as smoke runs.

| Interval | Markets | Resolved trades, total | Resolved per market | Time exposed | Max drawdown | Annualized daily volatility | Per-trade Sharpe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4h | 14 | 11,720 | 788–905 | 63.5%–69.9% | 85.60–204.37 R | 20.51–22.68 R | −0.176 to −0.045 |
| 1d | 14 | 1,623 | 98–141 | 50.4%–64.4% | 10.03–38.67 R | 6.93–10.90 R | −0.256 to 0.087 |

All rows are at standard costs and ranges are across markets. Each scope has 380 bull, 230 bear, 576 sideways and 61 unclassified BTC regime days. Exposure counts primary candles intersecting resolved positions. The completed-trade sample clears 30 for every market. Per-market risk with confidence intervals and the three cost settings is in the study export described in the [Phase 11 full-history report](phases/phase-11-full-history.md).

The optional descriptive pool gives each market equal weight in aligned daily realized R and resamples the same seven-day blocks across markets. The raw counts above are not independent observations. Each pool contains 1,247 dates and 178 non-overlapping seven-day blocks, and effective sample size remains uncertain.

| Pool | Cost | Annualized Sharpe | 95% interval |
| --- | --- | ---: | --- |
| 4h | 1× | −3.647 | [−5.126, −2.195] |
| 4h | 2× | −7.207 | [−8.828, −5.612] |
| 4h | 3× | −10.554 | [−12.267, −8.917] |
| 1d | 1× | −0.642 | [−1.946, 0.507] |
| 1d | 2× | −1.197 | [−2.496, −0.002] |
| 1d | 3× | −1.750 | [−3.057, −0.513] |

These diagnostics retain the fixed application engine, original B0 and B1 rules, and the same fee and slippage on the matched days. Perpetual funding is omitted. Execution and position sizing use each strategy's documented implementation. All 21 registered configurations remain **Unvalidated**. There is no nominee.

## Phase 11 market and regime slices

**Exploratory, not tested.** These tables describe the saved Phase 11 engine fills at 1× costs (10 bp fee and 2 bp slippage per side, with no USD-M funding). They combine both segments of the stored replay. The full window is 1 October 2021 to 1 March 2025 UTC, end exclusive. The early window is 1 October 2021 to 1 October 2022 UTC, end exclusive. The early window requires both entry and exit before its cutoff. Open plans are outside the saved resolved-trade sample.

- The regime uses the last fully closed Binance BTCUSDT spot daily candle and its close 60 days earlier. A return above +15% is bull, below −15% is bear, and the remainder is sideways. The first 61 UTC dates have insufficient lookback. The early window contains 20 bull, 113 sideways and 171 bear dates, plus those 61 unknown dates.
- **Trades and mean net R** use the entry regime. Intervals use the existing 1,000-replicate circular five-trade block bootstrap at the nominal 95% level. The all-regime early rows include trades with unknown entry regime.
- **Drawdown, volatility and Sharpe** use daily realized R from the saved exit bars, classified by the BTC regime at the start of each return day. Cash-flat days contribute zero. Regime drawdown is the cumulative drawdown over the selected days in date order. Volatility and Sharpe use 365-day annualization and a zero cash rate. **Exposure** is the share of selected days’ bars intersecting a saved resolved position, including its exit bar, regardless of its entry regime. A trade can enter in one regime and contribute portfolio measures in another. These measures use realized R and bar occupancy.
- Rows with fewer than 30 resolved entries show counts only. The daily risk and exposure denominators are the stated regime days. These exploratory figures do not enter the trust gate.

**Multiple comparisons.** Markets, intervals and overlapping date slices create many comparisons. Crypto pairs share market moves, and spot and perpetuals can share the same underlying asset. The nominal intervals have no multiplicity adjustment. A nominal interval excluding zero is descriptive and supplies no evidence of validation or benchmark superiority.

### Benchmark availability

| Strategy | Stored evidence | Requested market and regime / early-window splits |
| --- | --- | --- |
| B0 | Phase 11 stores the whole-window B0-1d comparator for both engine intervals, with one completed trade per market. | Unavailable from the retained result. Whole-window counts are listed below and are below 30. |
| B1 | Phase 11 stores whole-window B1-EMA-4h and B1-EMA-1d summaries. Whole-window counts are listed below. | Unavailable. The stored comparator summaries lack the individual fills, position timestamps and daily return paths needed to assign and measure the requested slices. |
| B2 | The published Phase 10 A1 results contain B2-EW and B2-IV train and validation aggregates. | Unavailable. There is no Phase 11 B2 result in the saved study. The October 2021–September 2022 interval was archive warm-up in Phase 10. |
| B3 | The published Phase 10 A1 results contain B3 train and validation aggregates. | Unavailable. There is no Phase 11 B3 result in the saved study. The October 2021–September 2022 interval was archive warm-up in Phase 10. |

The missing benchmark cells include trade counts, mean R and its interval, drawdown, volatility, Sharpe and exposure. The full-window benchmark counts give no information about missing slice counts. The Phase 10 publication remains available for its original periods. [Published Phase 10 A1 results](phases/phase-10-recovery.md#phase-10-a1-rerun)

### Engine sign consistency by regime

**Exploratory, not tested.** Each count and median uses market scopes with at least 30 resolved trades in that entry regime at 1× costs. Each qualifying scope has equal weight in the median. A positive interval requires its lower 95% bound to be strictly above zero. An em dash indicates that no market qualifies for the median.

| Window | Timeframe | Entry regime | Markets with n ≥ 30 | Mean net R > 0 | 95% interval entirely > 0 | Median mean net R |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Full stored | 4h | Bull | 14 | 0 | 0 | -0.138 |
| Full stored | 4h | Sideways | 14 | 0 | 0 | -0.121 |
| Full stored | 4h | Bear | 14 | 1 | 0 | -0.110 |
| Full stored | 1d | Bull | 14 | 7 | 0 | -0.018 |
| Full stored | 1d | Sideways | 14 | 5 | 0 | -0.054 |
| Full stored | 1d | Bear | 0 | 0 | 0 | — |
| Oct 2021–Sep 2022 | 4h | Bull | 0 | 0 | 0 | — |
| Oct 2021–Sep 2022 | 4h | Sideways | 14 | 2 | 0 | -0.162 |
| Oct 2021–Sep 2022 | 4h | Bear | 14 | 1 | 0 | -0.080 |
| Oct 2021–Sep 2022 | 1d | Bull | 0 | 0 | 0 | — |
| Oct 2021–Sep 2022 | 1d | Sideways | 0 | 0 | 0 | — |
| Oct 2021–Sep 2022 | 1d | Bear | 0 | 0 | 0 | — |

The nominal 95% intervals have no adjustment for the many comparisons across regimes, markets, timeframes and overlapping windows. Crypto markets are correlated, including spot and perpetual scopes on the same asset, so market counts cannot be treated as independent evidence. This summary stays outside the trust gate.

### Engine per-market results

#### Full stored window · 4h

<details>
<summary>Bull · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 255 | 380 | -0.045 [-0.216, 0.116] | 26.87 | 22.05 | -0.650 | 69.2% |
| ETH/USDT | 300 | 380 | -0.137 [-0.269, -0.008] | 41.84 | 22.03 | -1.698 | 65.4% |
| BNB/USDT | 250 | 380 | -0.304 [-0.453, -0.151] | 72.34 | 20.28 | -3.243 | 67.2% |
| XRP/USDT | 252 | 380 | -0.140 [-0.297, 0.053] | 48.14 | 22.23 | -1.638 | 65.4% |
| SOL/USDT | 289 | 380 | -0.149 [-0.285, -0.013] | 55.60 | 21.73 | -1.902 | 65.7% |
| ADA/USDT | 278 | 380 | -0.133 [-0.288, 0.044] | 51.79 | 22.04 | -1.549 | 67.7% |
| DOGE/USDT | 287 | 380 | -0.040 [-0.230, 0.156] | 54.43 | 23.65 | -0.468 | 64.3% |
| TRX/USDT | 267 | 380 | -0.072 [-0.240, 0.109] | 42.59 | 25.57 | -0.593 | 66.0% |
| LINK/USDT | 249 | 380 | -0.212 [-0.364, -0.049] | 69.24 | 20.37 | -2.590 | 67.7% |
| LTC/USDT | 273 | 380 | -0.366 [-0.495, -0.239] | 99.41 | 18.67 | -5.086 | 64.6% |
| BCH/USDT | 236 | 380 | -0.203 [-0.356, -0.040] | 54.07 | 19.09 | -2.624 | 72.4% |
| AVAX/USDT | 279 | 380 | -0.073 [-0.213, 0.070] | 29.05 | 19.79 | -1.022 | 66.0% |
| BTC/USDT:USDT | 252 | 380 | -0.061 [-0.223, 0.116] | 16.85 | 21.89 | -0.471 | 72.3% |
| ETH/USDT:USDT | 283 | 380 | -0.169 [-0.298, -0.039] | 55.24 | 21.47 | -2.141 | 64.3% |

</details>

<details>
<summary>Sideways · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 342 | 576 | -0.118 [-0.281, 0.049] | 46.92 | 21.31 | -1.352 | 65.2% |
| ETH/USDT | 392 | 576 | -0.171 [-0.314, -0.025] | 74.53 | 21.78 | -1.964 | 64.3% |
| BNB/USDT | 355 | 576 | -0.174 [-0.321, -0.029] | 76.56 | 22.15 | -2.084 | 68.5% |
| XRP/USDT | 376 | 576 | -0.170 [-0.317, -0.026] | 73.86 | 22.65 | -1.544 | 69.0% |
| SOL/USDT | 398 | 576 | -0.067 [-0.197, 0.067] | 54.23 | 20.88 | -0.797 | 65.6% |
| ADA/USDT | 395 | 576 | -0.071 [-0.204, 0.064] | 59.03 | 21.34 | -1.118 | 71.1% |
| DOGE/USDT | 373 | 576 | -0.120 [-0.249, 0.028] | 62.87 | 22.11 | -1.335 | 68.5% |
| TRX/USDT | 387 | 576 | -0.322 [-0.462, -0.177] | 132.46 | 22.19 | -3.723 | 69.1% |
| LINK/USDT | 377 | 576 | -0.122 [-0.264, 0.025] | 43.93 | 21.44 | -1.178 | 69.4% |
| LTC/USDT | 363 | 576 | -0.153 [-0.302, 0.002] | 74.16 | 21.91 | -1.960 | 69.6% |
| BCH/USDT | 377 | 576 | -0.117 [-0.255, 0.018] | 42.12 | 21.15 | -1.100 | 69.6% |
| AVAX/USDT | 438 | 576 | -0.066 [-0.189, 0.060] | 51.51 | 22.18 | -1.096 | 67.0% |
| BTC/USDT:USDT | 366 | 576 | -0.071 [-0.235, 0.088] | 39.20 | 21.56 | -1.089 | 69.3% |
| ETH/USDT:USDT | 398 | 576 | -0.184 [-0.343, -0.024] | 84.62 | 22.28 | -2.188 | 66.2% |

</details>

<details>
<summary>Bear · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 164 | 230 | -0.403 [-0.573, -0.192] | 59.30 | 18.66 | -4.902 | 68.8% |
| ETH/USDT | 170 | 230 | -0.089 [-0.270, 0.096] | 29.36 | 23.44 | -1.064 | 63.5% |
| BNB/USDT | 171 | 230 | -0.124 [-0.314, 0.073] | 20.11 | 23.65 | -1.191 | 64.0% |
| XRP/USDT | 142 | 230 | -0.054 [-0.282, 0.192] | 16.46 | 21.75 | -1.072 | 66.5% |
| SOL/USDT | 163 | 230 | -0.097 [-0.284, 0.107] | 19.89 | 21.27 | -1.066 | 61.5% |
| ADA/USDT | 151 | 230 | -0.090 [-0.287, 0.100] | 22.68 | 20.09 | -0.436 | 68.6% |
| DOGE/USDT | 157 | 230 | 0.004 [-0.203, 0.220] | 12.58 | 23.08 | 0.098 | 66.5% |
| TRX/USDT | 143 | 230 | -0.147 [-0.349, 0.068] | 30.03 | 19.26 | -1.459 | 73.4% |
| LINK/USDT | 155 | 230 | -0.106 [-0.287, 0.082] | 22.85 | 18.76 | -1.808 | 62.5% |
| LTC/USDT | 155 | 230 | -0.231 [-0.406, -0.043] | 31.40 | 20.98 | -1.961 | 62.9% |
| BCH/USDT | 152 | 230 | -0.118 [-0.357, 0.140] | 28.29 | 21.87 | -1.603 | 71.7% |
| AVAX/USDT | 153 | 230 | -0.093 [-0.326, 0.164] | 14.65 | 23.38 | -0.253 | 65.2% |
| BTC/USDT:USDT | 158 | 230 | -0.260 [-0.469, -0.059] | 42.83 | 19.04 | -2.889 | 72.8% |
| ETH/USDT:USDT | 159 | 230 | -0.113 [-0.300, 0.065] | 28.52 | 21.90 | -0.961 | 64.1% |

</details>

Across the 14 markets there are 11,720 eligible resolved trades, including 440 with unknown entry regime. The window excludes 0 trades whose entry was in the window and whose exit was at or after the cutoff.

#### Full stored window · 1d

<details>
<summary>Bull · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 53 | 380 | -0.040 [-0.365, 0.328] | 7.83 | 11.15 | 0.187 | 60.8% |
| ETH/USDT | 49 | 380 | 0.136 [-0.161, 0.479] | 6.00 | 11.54 | 0.892 | 66.8% |
| BNB/USDT | 40 | 380 | -0.088 [-0.396, 0.240] | 9.72 | 7.58 | -0.674 | 58.2% |
| XRP/USDT | 48 | 380 | 0.086 [-0.222, 0.407] | 5.52 | 8.43 | 0.333 | 57.9% |
| SOL/USDT | 48 | 380 | 0.005 [-0.380, 0.467] | 8.04 | 10.36 | 0.667 | 71.3% |
| ADA/USDT | 42 | 380 | 0.024 [-0.463, 0.505] | 8.02 | 8.51 | 0.084 | 53.4% |
| DOGE/USDT | 43 | 380 | -0.078 [-0.450, 0.325] | 8.29 | 9.88 | -0.055 | 67.9% |
| TRX/USDT | 44 | 380 | 0.212 [-0.182, 0.571] | 8.94 | 9.59 | 0.601 | 62.6% |
| LINK/USDT | 36 | 380 | -0.219 [-0.646, 0.239] | 9.81 | 12.76 | 0.231 | 65.8% |
| LTC/USDT | 46 | 380 | -0.495 [-0.697, -0.280] | 18.64 | 7.92 | -2.261 | 74.7% |
| BCH/USDT | 36 | 380 | -0.095 [-0.427, 0.207] | 9.38 | 6.78 | -0.853 | 72.4% |
| AVAX/USDT | 45 | 380 | 0.221 [-0.209, 0.641] | 6.25 | 11.74 | 1.475 | 67.1% |
| BTC/USDT:USDT | 44 | 380 | -0.070 [-0.395, 0.306] | 7.63 | 10.14 | 0.432 | 63.9% |
| ETH/USDT:USDT | 43 | 380 | 0.135 [-0.221, 0.545] | 6.05 | 10.58 | 0.733 | 71.3% |

</details>

<details>
<summary>Sideways · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 65 | 576 | -0.008 [-0.389, 0.393] | 16.94 | 9.97 | -0.309 | 64.4% |
| ETH/USDT | 55 | 576 | 0.169 [-0.200, 0.597] | 9.23 | 9.86 | 0.270 | 59.2% |
| BNB/USDT | 49 | 576 | -0.148 [-0.485, 0.177] | 9.32 | 6.85 | -0.513 | 68.9% |
| XRP/USDT | 40 | 576 | -0.264 [-0.734, 0.165] | 11.34 | 7.36 | -0.556 | 56.9% |
| SOL/USDT | 56 | 576 | 0.011 [-0.275, 0.324] | 11.52 | 9.67 | -0.055 | 68.9% |
| ADA/USDT | 43 | 576 | -0.085 [-0.488, 0.372] | 13.75 | 6.50 | -0.478 | 72.9% |
| DOGE/USDT | 50 | 576 | -0.472 [-0.752, -0.188] | 30.82 | 7.43 | -2.338 | 61.8% |
| TRX/USDT | 62 | 576 | -0.261 [-0.554, 0.057] | 18.66 | 8.39 | -1.207 | 60.9% |
| LINK/USDT | 61 | 576 | 0.116 [-0.273, 0.535] | 18.31 | 7.35 | -0.807 | 58.0% |
| LTC/USDT | 52 | 576 | -0.310 [-0.637, 0.006] | 20.37 | 7.23 | -1.537 | 68.6% |
| BCH/USDT | 48 | 576 | -0.024 [-0.352, 0.331] | 8.79 | 7.43 | -0.334 | 71.2% |
| AVAX/USDT | 48 | 576 | 0.078 [-0.350, 0.529] | 19.56 | 6.91 | -0.803 | 67.4% |
| BTC/USDT:USDT | 61 | 576 | -0.134 [-0.463, 0.249] | 19.40 | 7.89 | -1.024 | 62.0% |
| ETH/USDT:USDT | 45 | 576 | 0.184 [-0.273, 0.674] | 10.81 | 8.51 | 0.371 | 58.9% |

</details>

<details>
<summary>Bear · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 23 | 230 | — | — | — | — | — |
| ETH/USDT | 22 | 230 | — | — | — | — | — |
| BNB/USDT | 18 | 230 | — | — | — | — | — |
| XRP/USDT | 24 | 230 | — | — | — | — | — |
| SOL/USDT | 21 | 230 | — | — | — | — | — |
| ADA/USDT | 13 | 230 | — | — | — | — | — |
| DOGE/USDT | 18 | 230 | — | — | — | — | — |
| TRX/USDT | 13 | 230 | — | — | — | — | — |
| LINK/USDT | 19 | 230 | — | — | — | — | — |
| LTC/USDT | 18 | 230 | — | — | — | — | — |
| BCH/USDT | 20 | 230 | — | — | — | — | — |
| AVAX/USDT | 21 | 230 | — | — | — | — | — |
| BTC/USDT:USDT | 20 | 230 | — | — | — | — | — |
| ETH/USDT:USDT | 21 | 230 | — | — | — | — | — |

</details>

Across the 14 markets there are 1,623 eligible resolved trades, including 0 with unknown entry regime. The window excludes 0 trades whose entry was in the window and whose exit was at or after the cutoff.

#### October 2021 to September 2022 · 4h

<details>
<summary>All · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 228 | 365 | -0.302 [-0.465, -0.123] | 68.79 | 17.97 | -3.828 | 63.4% |
| ETH/USDT | 272 | 365 | -0.185 [-0.350, -0.027] | 51.33 | 22.02 | -2.288 | 59.1% |
| BNB/USDT | 247 | 365 | -0.274 [-0.431, -0.091] | 69.33 | 22.16 | -3.053 | 60.2% |
| XRP/USDT | 219 | 365 | -0.132 [-0.322, 0.060] | 36.12 | 20.81 | -1.391 | 65.3% |
| SOL/USDT | 225 | 365 | -0.103 [-0.268, 0.045] | 32.80 | 18.49 | -1.249 | 60.4% |
| ADA/USDT | 225 | 365 | 0.003 [-0.183, 0.200] | 15.60 | 20.51 | 0.030 | 64.5% |
| DOGE/USDT | 244 | 365 | -0.054 [-0.232, 0.130] | 21.79 | 22.09 | -0.594 | 59.2% |
| TRX/USDT | 235 | 365 | -0.239 [-0.404, -0.066] | 57.53 | 19.18 | -2.932 | 65.8% |
| LINK/USDT | 238 | 365 | -0.173 [-0.306, -0.028] | 41.99 | 19.12 | -2.151 | 60.3% |
| LTC/USDT | 238 | 365 | -0.212 [-0.358, -0.054] | 54.44 | 19.45 | -2.594 | 62.1% |
| BCH/USDT | 222 | 365 | -0.104 [-0.330, 0.090] | 29.13 | 20.87 | -1.111 | 65.8% |
| AVAX/USDT | 245 | 365 | 0.055 [-0.120, 0.246] | 15.15 | 22.25 | 0.603 | 59.0% |
| BTC/USDT:USDT | 238 | 365 | -0.199 [-0.374, -0.027] | 47.30 | 18.73 | -2.525 | 67.4% |
| ETH/USDT:USDT | 262 | 365 | -0.099 [-0.260, 0.048] | 26.91 | 20.91 | -1.240 | 60.6% |

</details>

<details>
<summary>Bull · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 10 | 20 | — | — | — | — | — |
| ETH/USDT | 16 | 20 | — | — | — | — | — |
| BNB/USDT | 13 | 20 | — | — | — | — | — |
| XRP/USDT | 12 | 20 | — | — | — | — | — |
| SOL/USDT | 13 | 20 | — | — | — | — | — |
| ADA/USDT | 17 | 20 | — | — | — | — | — |
| DOGE/USDT | 23 | 20 | — | — | — | — | — |
| TRX/USDT | 17 | 20 | — | — | — | — | — |
| LINK/USDT | 14 | 20 | — | — | — | — | — |
| LTC/USDT | 18 | 20 | — | — | — | — | — |
| BCH/USDT | 3 | 20 | — | — | — | — | — |
| AVAX/USDT | 10 | 20 | — | — | — | — | — |
| BTC/USDT:USDT | 14 | 20 | — | — | — | — | — |
| ETH/USDT:USDT | 14 | 20 | — | — | — | — | — |

</details>

<details>
<summary>Sideways · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 69 | 113 | -0.216 [-0.552, 0.088] | 23.50 | 18.27 | -3.477 | 64.7% |
| ETH/USDT | 94 | 113 | -0.242 [-0.508, 0.054] | 28.17 | 19.22 | -4.202 | 60.2% |
| BNB/USDT | 63 | 113 | -0.420 [-0.683, -0.134] | 34.12 | 18.11 | -5.664 | 62.7% |
| XRP/USDT | 68 | 113 | -0.174 [-0.466, 0.148] | 14.01 | 18.57 | -1.355 | 68.1% |
| SOL/USDT | 66 | 113 | -0.225 [-0.476, 0.044] | 25.37 | 16.35 | -3.903 | 65.0% |
| ADA/USDT | 65 | 113 | 0.202 [-0.137, 0.540] | 4.61 | 20.87 | 1.207 | 70.8% |
| DOGE/USDT | 68 | 113 | -0.148 [-0.455, 0.133] | 15.84 | 20.86 | -1.683 | 62.8% |
| TRX/USDT | 75 | 113 | -0.444 [-0.683, -0.210] | 31.98 | 20.32 | -4.748 | 67.8% |
| LINK/USDT | 78 | 113 | -0.145 [-0.364, 0.053] | 13.78 | 19.63 | -1.803 | 71.4% |
| LTC/USDT | 70 | 113 | -0.211 [-0.506, 0.077] | 21.73 | 18.01 | -3.146 | 69.5% |
| BCH/USDT | 70 | 113 | -0.110 [-0.457, 0.262] | 12.37 | 21.41 | -0.855 | 64.3% |
| AVAX/USDT | 83 | 113 | 0.152 [-0.166, 0.436] | 12.04 | 22.90 | 1.594 | 62.8% |
| BTC/USDT:USDT | 73 | 113 | -0.111 [-0.458, 0.216] | 19.70 | 18.97 | -2.321 | 71.7% |
| ETH/USDT:USDT | 87 | 113 | -0.151 [-0.440, 0.139] | 17.70 | 20.13 | -2.597 | 61.9% |

</details>

<details>
<summary>Bear · 4h · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 122 | 171 | -0.333 [-0.562, -0.112] | 35.92 | 18.49 | -4.061 | 69.6% |
| ETH/USDT | 130 | 171 | -0.048 [-0.276, 0.177] | 16.19 | 25.45 | -0.298 | 62.1% |
| BNB/USDT | 136 | 171 | -0.145 [-0.380, 0.111] | 18.66 | 25.10 | -1.119 | 62.1% |
| XRP/USDT | 113 | 171 | -0.014 [-0.290, 0.250] | 14.50 | 22.98 | -0.407 | 67.2% |
| SOL/USDT | 117 | 171 | -0.098 [-0.302, 0.124] | 19.05 | 20.45 | -0.939 | 59.6% |
| ADA/USDT | 116 | 171 | -0.030 [-0.269, 0.198] | 17.14 | 21.32 | -0.084 | 69.0% |
| DOGE/USDT | 126 | 171 | -0.021 [-0.265, 0.222] | 12.58 | 23.82 | -0.376 | 62.1% |
| TRX/USDT | 103 | 171 | -0.085 [-0.338, 0.157] | 19.81 | 18.67 | -1.142 | 75.0% |
| LINK/USDT | 111 | 171 | -0.111 [-0.304, 0.090] | 14.29 | 18.71 | -1.321 | 59.9% |
| LTC/USDT | 121 | 171 | -0.196 [-0.411, 0.013] | 25.77 | 21.25 | -1.986 | 60.8% |
| BCH/USDT | 116 | 171 | -0.075 [-0.374, 0.230] | 15.68 | 22.53 | -1.024 | 71.7% |
| AVAX/USDT | 117 | 171 | 0.011 [-0.260, 0.273] | 14.21 | 24.43 | 0.437 | 62.7% |
| BTC/USDT:USDT | 121 | 171 | -0.205 [-0.475, 0.064] | 25.53 | 19.93 | -1.968 | 72.9% |
| ETH/USDT:USDT | 126 | 171 | -0.024 [-0.233, 0.183] | 12.47 | 22.60 | 0.180 | 63.4% |

</details>

Across the 14 markets there are 3,338 eligible resolved trades, including 440 with unknown entry regime. The window excludes 9 trades whose entry was in the window and whose exit was at or after the cutoff.

#### October 2021 to September 2022 · 1d

<details>
<summary>All · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 34 | 365 | -0.190 [-0.667, 0.355] | 10.38 | 8.15 | -0.792 | 46.8% |
| ETH/USDT | 29 | 365 | — | — | — | — | — |
| BNB/USDT | 24 | 365 | — | — | — | — | — |
| XRP/USDT | 30 | 365 | -0.199 [-0.692, 0.419] | 12.74 | 7.01 | -0.852 | 34.8% |
| SOL/USDT | 25 | 365 | — | — | — | — | — |
| ADA/USDT | 19 | 365 | — | — | — | — | — |
| DOGE/USDT | 34 | 365 | -0.581 [-0.854, -0.182] | 19.75 | 6.16 | -3.204 | 45.2% |
| TRX/USDT | 25 | 365 | — | — | — | — | — |
| LINK/USDT | 28 | 365 | — | — | — | — | — |
| LTC/USDT | 23 | 365 | — | — | — | — | — |
| BCH/USDT | 21 | 365 | — | — | — | — | — |
| AVAX/USDT | 25 | 365 | — | — | — | — | — |
| BTC/USDT:USDT | 31 | 365 | -0.080 [-0.638, 0.555] | 11.47 | 7.64 | -0.325 | 49.6% |
| ETH/USDT:USDT | 26 | 365 | — | — | — | — | — |

</details>

<details>
<summary>Bull · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 2 | 20 | — | — | — | — | — |
| ETH/USDT | 2 | 20 | — | — | — | — | — |
| BNB/USDT | 0 | 20 | — | — | — | — | — |
| XRP/USDT | 0 | 20 | — | — | — | — | — |
| SOL/USDT | 3 | 20 | — | — | — | — | — |
| ADA/USDT | 2 | 20 | — | — | — | — | — |
| DOGE/USDT | 5 | 20 | — | — | — | — | — |
| TRX/USDT | 3 | 20 | — | — | — | — | — |
| LINK/USDT | 1 | 20 | — | — | — | — | — |
| LTC/USDT | 0 | 20 | — | — | — | — | — |
| BCH/USDT | 1 | 20 | — | — | — | — | — |
| AVAX/USDT | 1 | 20 | — | — | — | — | — |
| BTC/USDT:USDT | 2 | 20 | — | — | — | — | — |
| ETH/USDT:USDT | 2 | 20 | — | — | — | — | — |

</details>

<details>
<summary>Sideways · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 13 | 113 | — | — | — | — | — |
| ETH/USDT | 13 | 113 | — | — | — | — | — |
| BNB/USDT | 10 | 113 | — | — | — | — | — |
| XRP/USDT | 14 | 113 | — | — | — | — | — |
| SOL/USDT | 9 | 113 | — | — | — | — | — |
| ADA/USDT | 9 | 113 | — | — | — | — | — |
| DOGE/USDT | 14 | 113 | — | — | — | — | — |
| TRX/USDT | 13 | 113 | — | — | — | — | — |
| LINK/USDT | 13 | 113 | — | — | — | — | — |
| LTC/USDT | 11 | 113 | — | — | — | — | — |
| BCH/USDT | 5 | 113 | — | — | — | — | — |
| AVAX/USDT | 8 | 113 | — | — | — | — | — |
| BTC/USDT:USDT | 12 | 113 | — | — | — | — | — |
| ETH/USDT:USDT | 10 | 113 | — | — | — | — | — |

</details>

<details>
<summary>Bear · 1d · exploratory, not tested</summary>

| Market | Trades | Selected UTC days | Mean net R [95% interval] | Drawdown (R) | Ann. vol (R) | Ann. Sharpe | Exposure |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 19 | 171 | — | — | — | — | — |
| ETH/USDT | 14 | 171 | — | — | — | — | — |
| BNB/USDT | 14 | 171 | — | — | — | — | — |
| XRP/USDT | 16 | 171 | — | — | — | — | — |
| SOL/USDT | 13 | 171 | — | — | — | — | — |
| ADA/USDT | 8 | 171 | — | — | — | — | — |
| DOGE/USDT | 15 | 171 | — | — | — | — | — |
| TRX/USDT | 9 | 171 | — | — | — | — | — |
| LINK/USDT | 14 | 171 | — | — | — | — | — |
| LTC/USDT | 12 | 171 | — | — | — | — | — |
| BCH/USDT | 15 | 171 | — | — | — | — | — |
| AVAX/USDT | 16 | 171 | — | — | — | — | — |
| BTC/USDT:USDT | 17 | 171 | — | — | — | — | — |
| ETH/USDT:USDT | 14 | 171 | — | — | — | — | — |

</details>

Across the 14 markets there are 374 eligible resolved trades, including 0 with unknown entry regime. The window excludes 5 trades whose entry was in the window and whose exit was at or after the cutoff.

#### Stored benchmark coverage by market

Counts below cover the complete Phase 11 archive at 1× costs. The benchmark split cells are unavailable.

| Market | B0 at 4h comparison | B1-EMA-4h | B0 at 1d comparison | B1-EMA-1d |
| --- | ---: | ---: | ---: | ---: |
| BTC/USDT | 1 | 67 | 1 | 9 |
| ETH/USDT | 1 | 74 | 1 | 12 |
| BNB/USDT | 1 | 73 | 1 | 11 |
| XRP/USDT | 1 | 69 | 1 | 13 |
| SOL/USDT | 1 | 68 | 1 | 11 |
| ADA/USDT | 1 | 62 | 1 | 8 |
| DOGE/USDT | 1 | 66 | 1 | 10 |
| TRX/USDT | 1 | 79 | 1 | 12 |
| LINK/USDT | 1 | 67 | 1 | 16 |
| LTC/USDT | 1 | 84 | 1 | 12 |
| BCH/USDT | 1 | 68 | 1 | 16 |
| AVAX/USDT | 1 | 54 | 1 | 9 |
| BTC/USDT:USDT | 1 | 67 | 1 | 9 |
| ETH/USDT:USDT | 1 | 75 | 1 | 12 |
