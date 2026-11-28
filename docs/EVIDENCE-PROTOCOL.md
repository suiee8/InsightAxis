# InsightAxis Phase 10 evidence protocol

Registered 2026-11-25 before any Phase 10 strategy outcomes. This protocol fixes the dataset, configurations, evaluation and decision rules. The [trial register](EVIDENCE-TRIALS.csv) records the 21 declared configurations. Changes made after results are seen require an explicit amendment, a new fingerprint and a new trial entry. Validation results do not authorize opening the final holdout. Past Phase 9 runs are disclosed in [Phase 9](phases/phase-9.md) and are outside this experiment.

## Universe and splits

Binance public UTC archives. BTCUSDT and ETHUSDT spot and USD-M perpetuals, plus BNBUSDT, XRPUSDT, SOLUSDT, ADAUSDT, DOGEUSDT, TRXUSDT, LINKUSDT, LTCUSDT, BCHUSDT and AVAXUSDT spot. This is a fixed, liquid, long-listed universe with survivorship bias. Each split starts with cash. Date ends below are exclusive.

| Slice | From UTC | To UTC | Days |
| --- | --- | --- | ---: |
| Archive warmup | 2021-10-01 | 2022-10-01 | 365 |
| Train | 2022-10-01 | 2024-05-17 | 594 |
| Validation | 2024-05-17 | 2025-03-10 | 297 |
| Final holdout | 2025-03-10 | 2026-01-01 | 297 |

Use only bars closed by the decision time, including independent 1d history for the engine's 4h decisions. Warmup can read earlier prices for indicators without trading on them. The evaluation stops after reporting train and validation. Until one configuration is explicitly approved, the strategy runner must not read candles, funding or trades on or after 2025-03-10 UTC. Importing the archives and checking their schema, integrity and completeness is allowed. Do not report holdout price paths, returns, trade counts or strategy outputs during import. The approved holdout configuration may be run once and its result recorded, with no retries for unfavorable or inconclusive results.

Audit every partition before evaluation. Require continuous, unique, aligned, structurally valid candles throughout warmup and each evaluated slice. A corrupt or missing series blocks the planned comparison, rather than triggering a substitute symbol or an invented row. Perpetual tests require funding coverage. Archive open interest, liquidations and aggTrade-derived flow are audited separately. They are not selection inputs. B3 and H1–H6 use the shipped historical engine inputs, including kline taker-buy fields and no unavailable book, macro or derivatives snapshot.

## Fixed configurations

| ID | Timeframes | Frozen rule |
| --- | --- | --- |
| B0 | 1D | Buy each of the 14 instruments at the first eligible open, hold until scheduled segment liquidation. |
| B1-DON | 4H, 1D | Long on a close above the highest high of the previous 20 closed bars. Exit on the ATR trailing stop. |
| B1-EMA | 4H, 1D | Long on a 20/50 EMA bullish crossover. Exit on a bearish crossover or the ATR trailing stop. |
| B2-EW | 1D | Long-only spot momentum. Rank by trailing 90-day close return, break ties by symbol, and hold the top 3 at equal weight. |
| B2-IV | 1D | Same as B2-EW, with weights proportional to inverse 30-day daily return standard deviation. Exclude a zero-volatility member before ranking. |
| B3 | 4H, 1D | Engine v1 engine-only verdict, unchanged. Use its original stop, TP1 and EW invalidation, with a maximum 48-bar review time. |
| H1 | 4H, 1D | Skip B3 plans whose estimated round-trip fee and slippage of 24 bp of the decision entry exceed 25% of the initial planned risk. |
| H2 | 4H, 1D | Skip when the planned stop is less than 1.0 × Wilder ATR(14) from the decision entry. |
| H3 | 4H, 1D | Require direction alignment with a rising/falling EMA of a fully closed higher timeframe and price strictly above/below it, respectively. Use 1D EMA(50) for 4H and UTC Monday-close weeks with EMA(13) for 1D. |
| H4 | 4H, 1D | Require Wilder ADX(14) of at least 25 on the signal bar. |
| H5 | 4H, 1D | Require positive-weight signals agreeing with the plan direction from at least two distinct engine tools. |
| H6 | 4H, 1D | Remove the fixed target. Keep the B3 initial stop, close invalidation and 48-bar review. Trail by 2 × Wilder ATR(14). |

B1's initial stop is signal close minus 3 × Wilder ATR(14), tightened from each held bar's close using the same distance. H6 also tightens from each closed bar's close, never loosens, and the new level is effective on the next bar. Use TA-Lib EMA, ATR and ADX on the causal archive prefix for the declared filters and benchmark rules. B1 sizes notional to 10% annualized volatility divided by trailing 30-bar return volatility annualized on a 365-day year, capped at the sleeve's equity. Zero or unavailable volatility means no entry. Recalculate size only at entry. The common accounting model carries cash at zero yield. B0, B1, B3 and H1–H6 split initial capital equally across independent instrument sleeves, with no rebalancing between sleeves. Engine shorts are eligible only on USD-M. B2 starts with the same total equity, uses spot only, and rebalances at Monday's open using information from the last completed daily bar. It trades the weight differences, closing positions FIFO for trade metrics, and keeps any uninvested balance in cash. This difference in investable exposure is reported alongside the comparison.

No combinations of H1–H6. No alternative thresholds, instruments, windows or rankings. There are 21 distinct configurations, including all baselines. A time frame is a distinct configuration. The stress and fill-order estimates for a configuration are fixed sensitivity calculations. They never enter parameter selection or increase the variant count. Report all configurations, whether executed or blocked, and every attempted configuration in the register.

## Fills, capital and cuts

Signal-based entries and close-derived exits (including invalidation and the 48-bar review) fill at the next observed scheduled open. Entry is skipped when the next open is already beyond a fixed stop or TP1. No spot borrowing. Stops active before the bar fill at the stop or at the open if the bar gaps through the stop. A touched target fills at its level. When both levels are touched, use stop-first and repeat as a predeclared sensitivity with target-first. An opening gap through the stop takes precedence in both calculations. Stop updates use closed bars only.

Base cost is 10 bp fee on executed notional and 2 bp adverse price slippage per side. Repeat with both multiplied by 0.5, 2 and 3. Freeze the H1 screen at nominal cost across all repeats. Use the Binance USD-M funding event rate and most recent 1h contract close available at the event as the funding notional price proxy. No archive mark-price assumption is silently substituted. A positive rate is a debit for longs and a credit for shorts. At a bar open fund the position carried into that timestamp before trades at the open. An open-through-stop exit occurs before later funding events in that bar. For fills whose intrabar time is unknown assume they occur after that bar's internal funding events and report this approximation. Scheduled segment liquidation occurs at the last bar's open, with fill costs. Positions do not carry across splits. Positions settled for the split are identified independently of strategy exits.

For purged walk-forward and selection diagnostics use eight consecutive UTC-day blocks in train, with boundaries given by integer floors of eighths of its length. Rerun each block from cash, suppress trades on its first seven calendar days, and settle by its last open. This purges exposure crossing a boundary and gives a one-week embargo. Indicator history can reach through an embargo using only bars already closed at decision time. Future data cannot warm earlier indicators. CSCV uses those same blocks, with each four-block train subset paired with its four held-out complements. Block returns are combined for the Sharpe score. The chronological validation window is kept outside CSCV.

## Reporting and selection

The primary score is net capital return and daily Sharpe (zero cash rate, 365 days). Returns account for all carried equity and cash. Mean R uses the actual entry-to-initial-stop distance for stopped strategies and entry notional as the disclosed risk reference for B0 and B2. Absolute R across these different denominators is descriptive. Report trade count, after-cost mean R, wins over net R > 0 with a Wilson 95% interval, net profit factor, max drawdown, Sharpe, and return, by split and by instrument and BTC regime. BTC regime is the latest complete BTCUSDT spot daily close divided by its 60-day-older close minus one. Above +15% is bull, below −15% is bear, otherwise sideways. Assign trades by entry and incremental portfolio returns by the most recent complete BTC daily bar at the start of the return day. Report missing classifications separately.

Use 2,000 circular moving-block bootstrap replicates with seven UTC days per block and seed 104729. Keep trades from all instruments together in an entry-day bucket. Estimate the 95% interval on mean R using the percentile method. The paired benchmark interval bootstraps daily return differences on the same calendar, using the same block length. Report the minimum detectable mean R at 80% power and two-sided 5% size as (1.96 + 0.842) times the block-bootstrap standard error and report effective limitations for sparse and overlapping samples. Report counts and occupied entry days for small groups. With fewer than two occupied entry days, the mean-R interval and minimum detectable edge are undefined. Definitions apply unchanged to all cost scenarios.

Report the Deflated Sharpe probability using the daily, unannualized Sharpe, its sample size, skewness and Pearson kurtosis, and the zero-mean expected maximum derived from the observed between-configuration daily Sharpe variance and the declared 21 trials. Record the number of valid Sharpe estimates used. Archive the variance from the common concatenated train and validation series for the one future approved holdout run. The multiple-trial benchmark and all daily samples are reported with their segment boundaries. Report CSCV PBO for the B1, B2 and B3/H families and for the joint strategy-selection set (all except B0). Use the within-split best in-sample Sharpe and the complementary rank, averaged over ties. PBO is the fraction with OOS rank at or below the median, with equal in-sample winners weighted equally. Failed/undefined estimates are disclosed with counts. Neither metric estimates a specific trade's success. [Deflated Sharpe Ratio](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=2460551) · [Probability of Backtest Overfitting](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=2326253)

Pick the B1 reference once by best nominal train daily Sharpe (ties by register order). Compare validation results with B0 and that B1 reference on the same daily calendar. Show the paired confidence intervals, including results that fail either comparison. If there is a configuration with positive nominal train return, positive nominal validation mean R, and a strictly positive lower paired bound against both references, nominate the one with highest nominal validation Sharpe (ties by register order). If none meets those conditions, nominate none. This nomination is a request for approval to test a single configuration. It grants no strategy any edge status.

The replay trust gate requires all of the following on the approved, untouched holdout: 300 or more trades spanning 3 or more assets and 2 or more regimes, positive net mean R with a 95% bootstrap lower bound at least zero, Deflated Sharpe probability at least 0.95 using the declared trial count, positive mean R at 2× cost, and positive expectancy in at least two thirds of evaluated assets. Forward validation also needs 100 or more live-resolved paper trades inside the replay interval. Position sizing, trust-gate UI, paper testing and production reliability work follow a separate review.

## Amendment A1 — data normalization and one controlled rerun

Approved 2026-11-28 before any A1 data verification or rerun. This amendment changes data eligibility and run accounting only. It does not change a strategy, configuration, universe, split, cost, fill, threshold, statistic, selection rule, or trial fingerprint. The original 21 registered fingerprints remain the identities of the 21 configurations. Record the A1 protocol commit separately in every rerun's provenance; do not regenerate or replace the frozen fingerprints.

### Normalization and frozen exclusions

Use the existing date-aware, lossless Binance SPOT timestamp conversion: for source records dated on or after 2025-01-01, timestamps are microseconds and are converted to the evaluator's canonical time unit. Apply this source-documented rule uniformly to all SPOT symbols and intervals. Do not change any OHLCV or other source values. Verify the conversion with deterministic fixtures against Binance REST klines on either side of the cutoff.

Exclude exactly these entire monthly receipt partitions from the registered data-quality/completeness scope, uniformly for all 21 configurations:

| Market | Symbol | Interval | Partition start | Reason |
| --- | --- | --- | --- | --- |
| SPOT | BTCUSDT | 1h | 2021-12-01 | Misaligned close time |
| SPOT | ETHUSDT | 1h | 2021-12-01 | Misaligned close time |
| SPOT | BTCUSDT | 1h | 2023-03-01 | Misaligned close time and missing hourly interval |
| SPOT | ETHUSDT | 1h | 2023-03-01 | Misaligned close time and missing hourly interval |

This list is frozen before the rerun. Do not repair, rewrite, interpolate, or selectively drop values or rows. Preserve the source ZIPs, receipts, Parquet files, and historical outputs unchanged. The gate must identify these four keys as the only approved exclusions; every other registered receipt must be present, checksum-verified, and pass the existing integrity checks or the rerun is blocked. These SPOT 1h partitions are not consumed by the 21 strategy arrays. SPOT 4h and 1d data are separate imported intervals, not aggregates derived from SPOT 1h. A test must fail if any registered strategy attempts to load an excluded key. This amendment does not exclude any 4h, 1d, USD-M 1h, or funding input. Any future exclusion affecting a consumed series requires a separate protocol amendment defining segment boundaries, indicator warm-up, and position settlement before execution.

### Attempt and variant budget

The maximum is 30 distinct registered strategy fingerprints, not 30 executions. This A1 rerun is restricted to the same 21 configurations and their unchanged fingerprints. Permit exactly one additional execution of each of those 21 configurations, recorded under a new run ID and linked to its original attempt. Reject a third execution of any configuration, a new/unregistered fingerprint, a duplicate attempt key, or any plan that would exceed 30 unique fingerprints. Thus this approved rerun may produce 42 recorded execution attempts but still counts as 21 unique variants. The attempt ledger and runner must enforce these rules before any configuration starts.

For the rerun report, calculate Deflated Sharpe with both N=21 unique configurations and N=42 recorded executions as a sensitivity; do not treat the duplicate executions as new strategy configurations for the 30-variant cap. Calculate PBO on the original 21-configuration set as defined above. Report old and rerun outputs side by side, including differences, without selecting between them.

### Holdout integrity-only access

The holdout remains sealed for every strategy, statistic, and plot. Integrity verification may inspect only source checksums, receipt metadata, row counts, and timestamp continuity; do not load or emit holdout prices, returns, trades, or derived performance. Record each holdout access with the literal classification `integrity-only`, its UTC time, scope, and check performed in the local holdout access log. If the holdout lock blocks row-count or timestamp-continuity checks, stop at source checksum and receipt verification only and record that limitation. This permission does not authorize strategy or price analysis on or after 2025-03-10.
