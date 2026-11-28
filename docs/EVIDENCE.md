# InsightAxis evidence report

**All 21 configurations are Unvalidated.** Phase 10.3 nominated no configuration. The final holdout remains sealed. InsightAxis is a charting and analysis aid. Its signals have no validated trading edge, and the app labels unvalidated verdicts and position-size suggestions “Unvalidated: paper trading only”.

The historical Windows results are labeled **“run on invalid data, not evidence.”** The approved A1 rerun reproduced all 21 configurations' train and validation payloads exactly, but this does not validate an edge: the original snapshot omitted 84 expected SPOT 1h receipts, and the final holdout remains sealed.

## A1 rerun

Run `phase10-a1-rerun-2026-11-28` completed once for each of the same 21 fingerprints. All per-trial metrics, daily returns, purged-fold returns, and aggregate selection results match the historical outputs exactly. The input SHA-256 also matches: `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9`. The four frozen SPOT 1h exclusions are not consumed by any of the 21 strategy inputs.

The strategy calculation sources match original commit `0ef13373145f03a8b1eb54ddb77cc7dc010cff79`. The actual rerun harness commit is `b8be05a460c95c502f62cde26028343190118251`, with evaluation-code SHA-256 `f9ec60c198538ff9f46369557eff63af2653b5822a8edc985a5c47236b9e8e08`. A1 protocol commit `717fa3be94ecd1cb0e18925c9aa40fb95949dd8e` and its SHA-256 `d57d1933cdc16b776ce391674a9c8bba7a70fc593bb3a842a65b45e61030a3de` are recorded separately from the original frozen fingerprint identity. The rerun uses seed `104729`; its provenance sidecar and outputs are in `<evidence-root>\phase10-a1-rerun-2026-11-28\`. The [recovery report](phases/phase-10-recovery.md#phase-10-a1-rerun) contains the side-by-side table, DSR sensitivity, PBO, audit results, and output hashes.

No result was selected between the historical and rerun outputs. Their exact match means there was no metric difference to attribute to data, calculation code, or nondeterminism. The historical results remain invalid as evidence; the rerun is still development/validation-only and all strategies remain Unvalidated.

## What was tested

The preregistered experiment used Binance archives for 14 instruments across 12 assets, with a warmup beginning in October 2021. Training ran from 1 October 2022 through 16 May 2024 UTC. Validation ran from 17 May 2024 through 9 March 2025 UTC. The sealed holdout starts on 10 March 2025 UTC. The run declared **21 trials** and used 21 valid estimates to freeze the DSR daily Sharpe variance. Code commit `0ef13373145f03a8b1eb54ddb77cc7dc010cff79` and pre-holdout input SHA-256 `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` are from the supplied run. The tracked [protocol](EVIDENCE-PROTOCOL.md) and [trial register](EVIDENCE-TRIALS.csv) define the fixed configurations, fills, costs, splits and statistics.

B0 was buy-and-hold. B1 comprised Donchian breakouts and EMA crossovers on 4h and 1d. B2 used equal-weight and inverse-volatility daily spot momentum. B3 was the original engine on 4h and 1d. The H variants applied one change at a time on those two timeframes. H1 screened for cost, H2 for ATR stop distance, H3 for higher-timeframe alignment, H4 for ADX regime, H5 for confluence and H6 used a trailing stop. Validation costs were 10 bp fee and 2 bp adverse slippage per side, plus the registered historical perpetual funding model.

## Results and trust status

The table below preserves the historical values (**run on invalid data, not evidence**); the A1 rerun matched them exactly. Benchmark columns are 95% paired daily return intervals in basis points per day. DSR values here use N=21; DSR sensitivity at N=42 and train/validation values for both trial counts are in the [recovery report](phases/phase-10-recovery.md#phase-10-a1-rerun). PBO refers to the family's training splits. The [full train and validation table](phases/phase-10-results.md) includes fingerprints, trade counts, win rates, drawdowns and all other reported metrics.

| Configuration | Train net % | Validation net % | Validation mean R (95% CI) | vs B0 (95% CI) | vs B1 (95% CI) | DSR (N=21) | PBO | Edge status |
| --- | ---: | ---: | --- | --- | --- | ---: | ---: | --- |
| B0-1d | 138.815 | 35.862 | 0.359 — | [0.000, 0.000] | [-22.570, 53.937] | 0.201 | — | Unvalidated |
| B1-DON-4h | 20.025 | 3.858 | 0.165 [-0.143, 0.518] | [-52.181, 22.712] | [-0.773, 2.246] | 0.217 | 0.429 | Unvalidated |
| B1-DON-1d | 14.481 | 2.883 | 0.160 [-0.606, 1.241] | [-52.590, 20.136] | [-3.788, 5.008] | 0.125 | 0.429 | Unvalidated |
| B1-EMA-4h | 14.678 | 1.954 | 0.135 [-0.191, 0.484] | [-53.937, 22.570] | [0.000, 0.000] | 0.145 | 0.429 | Unvalidated |
| B1-EMA-1d | 10.270 | 2.758 | 0.351 [-0.626, 1.898] | [-53.872, 21.455] | [-2.944, 3.870] | 0.163 | 0.429 | Unvalidated |
| B2-EW-1d | 304.760 | 70.434 | 0.221 [-0.004, 0.466] | [-8.300, 25.437] | [-20.683, 70.550] | 0.307 | 0.914 | Unvalidated |
| B2-IV-1d | 272.113 | 69.992 | 0.200 [-0.003, 0.426] | [-11.546, 27.181] | [-18.234, 66.837] | 0.314 | 0.914 | Unvalidated |
| B3-4h | -51.525 | -22.020 | -0.097 [-0.222, 0.029] | [-58.679, 10.609] | [-20.622, 4.957] | 0.004 | 0.000 | Unvalidated |
| B3-1d | 2.871 | -12.877 | -0.137 [-0.370, 0.091] | [-53.393, 11.506] | [-16.036, 7.542] | 0.011 | 0.000 | Unvalidated |
| H1-4h | -46.039 | -19.933 | -0.077 [-0.212, 0.050] | [-57.501, 11.368] | [-19.660, 5.601] | 0.005 | 0.000 | Unvalidated |
| H1-1d | 2.871 | -12.723 | -0.130 [-0.365, 0.098] | [-53.314, 11.584] | [-15.965, 7.553] | 0.012 | 0.000 | Unvalidated |
| H2-4h | -21.592 | -21.158 | -0.105 [-0.239, 0.030] | [-58.971, 11.669] | [-17.973, 1.711] | 0.002 | 0.000 | Unvalidated |
| H2-1d | 11.649 | -15.657 | -0.180 [-0.444, 0.067] | [-55.963, 10.611] | [-14.743, 2.663] | 0.003 | 0.000 | Unvalidated |
| H3-4h | -37.413 | -13.186 | -0.105 [-0.246, 0.028] | [-56.653, 15.567] | [-15.853, 6.918] | 0.010 | 0.000 | Unvalidated |
| H3-1d | -10.260 | -14.659 | -0.162 [-0.409, 0.068] | [-55.179, 11.594] | [-16.016, 5.735] | 0.007 | 0.000 | Unvalidated |
| H4-4h | -28.805 | -16.080 | -0.091 [-0.269, 0.082] | [-59.425, 15.406] | [-15.385, 3.781] | 0.004 | 0.000 | Unvalidated |
| H4-1d | 4.201 | 3.151 | -0.050 [-0.352, 0.210] | [-50.397, 19.311] | [-7.450, 10.214] | 0.087 | 0.000 | Unvalidated |
| H5-4h | -51.525 | -22.020 | -0.097 [-0.222, 0.029] | [-58.679, 10.609] | [-20.622, 4.957] | 0.004 | 0.000 | Unvalidated |
| H5-1d | 2.871 | -12.877 | -0.137 [-0.370, 0.091] | [-53.393, 11.506] | [-16.036, 7.542] | 0.011 | 0.000 | Unvalidated |
| H6-4h | -29.338 | 2.358 | 0.066 [-0.186, 0.354] | [-44.706, 16.313] | [-13.528, 18.183] | 0.074 | 0.000 | Unvalidated |
| H6-1d | 35.336 | 10.334 | 0.591 [-0.522, 2.314] | [-41.576, 15.535] | [-15.850, 25.275] | 0.124 | 0.000 | Unvalidated |

The train-selected comparator was `B1-EMA-4h`. Both B2 variants had higher realized validation net returns than both baselines, while every paired confidence interval against a distinct reference included zero. Every available validation mean-R interval included zero. B0 has no trade-level interval because it opens all trades on one day per split. Joint selection PBO was 2/70 (2.86%), with zero undefined scores. B1 family PBO was 30/70, B2 was 64/70, and the engine family was 0/70. The largest validation DSR was 0.314 for `B2-IV-1d` at N=21 (0.232 at N=42). None met the predeclared nomination rule.

## Trust gate and paper monitoring

Ordinary replay, walk-forward backtesting and development validation do not change a strategy’s edge status. The replay gate requires one operator-approved, untouched holdout record for the exact configuration. It requires at least 300 trades spanning three assets and two regimes, positive after-cost mean R with a bootstrap 95% lower bound at least zero, DSR of at least 0.95 using the 21 declared trials, positive mean R at double costs, and positive expectancy in at least two-thirds of assets. The forward gate additionally requires at least 100 newly resolved, comparable live paper trades whose after-cost mean R falls inside the replay interval. The app has no such approval record.

The API accepts one local evidence JSON via `IA_APPROVED_HOLDOUT_FILE` for a future authorized run. This is an operator-attested record. The operator verifies that it matches the frozen protocol and the live strategy’s exact inputs and fills before installing it. Its schema is defined by `ApprovedHoldout` in `apps/api/src/insightaxis_api/ledger/edge.py`. Keep the approval reference and original holdout artifacts with the record. The API has no route that opens the sealed dataset or promotes an ordinary replay to approved evidence.

Live verdicts are recorded by the existing ledger. Eligible engine-only plans can enroll prospectively when the paper risk budget permits. One open paper position per market is allowed, and the resolver charges the same fee and slippage basis as the matched replay. Paper equity compounds after-cost outcomes at the initial risk weights. The ledger can compare a cohort to an earlier app replay of the same market, timeframe, underlying replay engine fingerprint and cost settings. It flags the first cumulative paper mean outside the replay mean-R interval after 30 resolved trades. Its equity interval projects the replay mean-R bounds at the recorded risk weights. Ordinary app replay uses closed chart bars and higher-timeframe history, and live analyst verdicts can also use forming prices, lower timeframes and optional data. The live configuration has its own fingerprint, so an ordinary replay fingerprint cannot validate the live analyst. An approved holdout record for the live strategy requires equivalent inputs and fills.

Position sizing defaults to 0.5% of equity per trade and is capped at 1%. The paper limits are 10% target annual volatility, 2% daily and 4% weekly realized loss, 3% open stop-risk heat and 0.75 absolute correlation. The estimate uses 30 daily returns for volatility and at least 20 matched dates for correlation. Monte Carlo risk statistics use 2,000 independent resamples of the observed net trade outcomes, preserving each trade’s modeled costs. The horizon is the sample’s trade count. Ruin means equity reaches half its starting value. For signal-only backtests without stops, entry equity defines 1R. These risk estimates do not model dependence among trades, gaps beyond a stop or unobserved tail losses.

## Reproducibility and coverage

App replay and backtest runs have a recorded run ID, data SHA-256, Git commit, code SHA-256, configuration fingerprint, cost model and random seed. Replay records include hashes for the supplied engine input, decisions and resolution candles when available. The API retains provenance at `/api/v1/ledger/run-provenance/{run_id}`. The original 10.3 runner stores its own preregistered provenance alongside the development outputs. Source checkouts resolve their Git commit automatically. For a packaged or Compose deployment, set `IA_CODE_COMMIT` to the source’s full Git SHA. New application replays and backtests require a known source revision. Older records can lack the revision.

The golden fixture uses 280 frozen synthetic daily candles and hashes 161 engine decisions, including 81 trade plans. The app blocks a new verdict if its candle input is stale or gapped. The continuous-feed check covers every returned bar and the latest expected close. Session-based feeds use the provider’s reported trading periods and look for gaps inside known regular equity sessions. Without a complete historical exchange calendar, a missing whole session cannot always be distinguished from a holiday.

The fixed, long-listed pair universe introduces survivorship bias. There is no historical order book, queue position or market impact. Simulated perpetual funding uses archived rates and the latest available 1h contract close as a notional proxy, with the protocol’s assumption for unknown intrabar fill times. The app’s ordinary replay and backtest tools model fees and slippage and omit funding. Sparse and correlated trades limit inferences. The A1 run independently reproduced the historical train/validation payloads, but the original raw ZIP collection and original strategy-run access log remain unavailable.

A separate [official archive audit](phases/phase-10-audit.md#archive-verification) imported data through February 2025 before A1. Its unamended reader rejected that dataset on a kline integrity flag; the A1 rerun used the subsequently approved frozen exclusions and fail-closed receipt checks.

Coverage remains limited: 61 ETHUSDT USD-M metrics archives are missing and are outside the registered benchmark inputs; the frozen exclusions are BTCUSDT and ETHUSDT SPOT 1h for 2021-12 and 2023-03; and aggTrades-to-kline volume reconciliation was not run. The integrity-only holdout audit verified 2,176/2,176 partitions, with no price access. It found two three-slot gaps in BTCUSDT and ETHUSDT USD-M metrics on 2025-08-29, outside the registered inputs. All strategies remain Unvalidated.

The [evidence recovery report](phases/phase-10-recovery.md) inventories the recovered outputs, snapshot, receipts and hashes; independently verifies the offending Binance ZIPs against published checksums; and corroborates the timestamps and missing hour with Binance REST data. Original raw ZIPs and the strategy-run access log remain unavailable.
