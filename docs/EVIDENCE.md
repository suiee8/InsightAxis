# InsightAxis evidence report

**All 21 configurations are Unvalidated.** Phase 10.3 nominated no configuration. The final holdout remains sealed. InsightAxis is a charting and analysis aid. Its signals have no validated trading edge, and the app labels unvalidated verdicts and position-size suggestions “Unvalidated: paper trading only”.

The historical Windows results are labeled **“run on invalid data, not evidence.”** The approved A1 rerun reproduced the original train and validation payloads for all 21 configurations exactly: per-trial metrics, daily nominal returns, purged-train returns, and aggregate selection results. It did not produce or reproduce holdout results, recreate the original Windows execution environment, or recover the original raw ZIP set or strategy-run access log. This reproduction does not validate an edge: the original snapshot omitted 84 expected SPOT 1h receipts, and the final holdout remains sealed.

## A1 rerun

Run `phase10-a1-rerun-2026-11-28` completed once for each of the same 21 fingerprints. All per-trial metrics, daily nominal returns, purged-train returns, and aggregate selection results match the historical outputs exactly. No holdout results were run or reproduced. The input SHA-256 also matches: `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9`. The four frozen SPOT 1h exclusions are not consumed by any of the 21 strategy inputs.

The strategy calculation sources match original commit `0ef13373145f03a8b1eb54ddb77cc7dc010cff79`. The actual rerun harness commit is `b8be05a460c95c502f62cde26028343190118251`, with evaluation-code SHA-256 `f9ec60c198538ff9f46369557eff63af2653b5822a8edc985a5c47236b9e8e08`. A1 protocol commit `717fa3be94ecd1cb0e18925c9aa40fb95949dd8e` and its SHA-256 `d57d1933cdc16b776ce391674a9c8bba7a70fc593bb3a842a65b45e61030a3de` are recorded separately from the original frozen fingerprint identity. The rerun uses seed `104729`; its provenance sidecar and outputs are in `<evidence-root>\phase10-a1-rerun-2026-11-28\`. The [recovery report](phases/phase-10-recovery.md#phase-10-a1-rerun) contains the side-by-side table, DSR sensitivity, PBO, audit results, and output hashes.

No result was selected between the historical and rerun outputs. Their exact match means there was no metric difference to attribute to data, calculation code, or nondeterminism. The historical results remain invalid as evidence; the rerun is still development/validation-only and all strategies remain Unvalidated.

## What was tested

The preregistered experiment used Binance archives for 14 instruments across 12 assets, with a warmup beginning in October 2021. Training ran from 1 October 2022 through 16 May 2024 UTC. Validation ran from 17 May 2024 through 9 March 2025 UTC. The sealed holdout starts on 10 March 2025 UTC. The run declared **21 trials** and used 21 valid estimates to freeze the DSR daily Sharpe variance. Code commit `0ef13373145f03a8b1eb54ddb77cc7dc010cff79` and pre-holdout input SHA-256 `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9` are from the supplied run. The tracked [protocol](EVIDENCE-PROTOCOL.md) and [trial register](EVIDENCE-TRIALS.csv) define the fixed configurations, fills, costs, splits and statistics.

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
