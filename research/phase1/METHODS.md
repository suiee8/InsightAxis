# Phase 1 validation protocol

## Scope and source boundaries

Use only the four Binance USD-M contracts and the existing binary one-hour target. A close above the target open is up. All other known closes, including flat closes, are non-up. All labels in this study are historical and exploratory. No candidate can earn a confirmatory verdict here.

[Binance's USD-M archive documentation](https://github.com/binance/binance-public-data) describes the candle files and checksum convention. Colab checks the SHA-256 receipts, validates minute opens and closes on the UTC grid, and reduces one month at a time to Parquet. December 2026 uses only daily candle files through December 30. The latest allowed request ends at December 31 00:00 UTC, exclusive. The notebook never requests a December 2026 monthly file. The 2019 availability check requests daily checksum files and a time-limited first-candle lookup.

For each target opening at T, a call is due at T minus 60 minutes. Only the preceding 720 closed minutes determine eligibility. All contract fields must be finite with positive volume, quote volume and trade count. There is no future activity, volatility, price-movement or funding screen. Missing target prices are logged and excluded from scored denominators. Final historical minute bars are assumed available at close. The archive cannot establish actual publication delays, historical revisions or fill quality.

## Model and baselines

The research comparison fits logistic regression separately per contract. It does not run the production engine. Both the hourly control and the staggered model take five signed returns. For each of 1, 2, 4, 8 and 12 hours before the call, encode a positive return as +1 and all others as −1. This fixed transform needs no fitted scale. A Newton solver groups identical inputs into 32 patterns and evaluates the exact weighted binomial objective. The L2 penalty on the summed loss is half the squared intercept plus five times the sum of squared slopes. All probability decisions use 0.50, including ties as up.

The model fits at 30-minute intervals of target starts with 60-minute labels. Each sample gets the mean reciprocal number of labels open over its two half-hours. Isolated observations get 1, an overlap on one side gives 0.75 and overlaps on both sides give 0.5. The last staggered target at 23:30 of each month is omitted because its label crosses the training boundary. Hourly labels used in evaluation do not overlap within a contract.

- The first available month supplies training only. Missing or empty training histories cannot issue a forecast.
- A fit uses only labels closed by the first instant of the new UTC month. The first forecast under that fit occurs at 01:00 for the 02:00 open. This leaves one full hour after the latest possible training close. The earlier fit covers 00:00 and 01:00 targets where available.
- The candidate uses either all past months or the latest six. At every refresh it chooses the smaller cumulative Brier loss on previously settled walk-forward predictions for that market. Ties select the expanding fit. No test-month information affects that choice.
- Controls use past hourly majority, always up, the previous completed hour, trailing four-hour momentum, expanding hourly logistic and always non-up. The last control links back to the Phase 0 comparison. The historical ridge equations are outside this new logistic-only comparison.

## Costs and interpretation

Each scored call takes unit notional long for up and short otherwise, from the target open through its close. No compounding, leverage or order-size model is assumed. The cost assumptions are 10 basis points of round-trip taker fees and 1 basis point of slippage on each side. Gross basis points equal 10,000 × side × (close / open − 1). Net subtracts 12 basis points and the signed funding charge.

Use archived funding settlements, with the [official historical funding endpoint](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History) as a bounded fallback. The simulation assigns a settlement at the open to the entering position on constant notional, with positive rates charged to longs and credited to shorts. [Binance describes uncertainty around settlement timing](https://www.binance.com/en/support/faq/detail/360033525031). A trade near the boundary could be assigned differently in practice. Historical funding only enters accounting, never predictors, model selection or eligibility. Gaps beyond the estimated monthly settlement interval are unpriced. Report gross and fee-plus-slippage returns across all scored calls separately from net returns on priced calls.

For a model with average full-cost return A when direction is correct and B when wrong, the implied break-even hit rate is −B / (A − B), provided A > B. A value above 100% is infeasible. This is conditional on those payoffs and the priced sample. It is not a prospective probability threshold or a universal break-even rate.

## Uncertainty and checks

The paired bootstrap draws 3,000 circular sequences of seven contiguous UTC days. Each draw uses identical calendar-day multiplicities across markets and strategies and retains empty days. Intervals are 2.5th and 97.5th percentiles of call-weighted metrics. The paired comparison reselects the best baseline on each bootstrap draw to account for competing controls. Each market and the pooled result get a separate comparison.

For the 100 placebo runs, permute calendar blocks of seven days including shorter month-end fragments within each month. The sequence is shared across markets. Outcomes remain in order within fragments and observed eligibility stays fixed. With missing observations, markets can have different fragment sizes. Every run refits all three logistic paths, recalculates past majority, repeats the expanding versus six-month choice and recomputes baseline rankings. The one-sided statistic is mean net return minus the best control. Count ties against the candidate, use the plus-one correction, and Bonferroni-adjust over four markets and the pool. The smallest possible adjusted value is 5/101. The timing and data checks use deterministic fixtures and never supplement observed data.

Positive return with a positive lower 95% bound, a paired advantage, at least 70% profitable test months, profitability after dropping the best month, a corrected placebo win and adequate independent observations are all required. No condition is loosened. For planning, the independent-call requirement uses a hypothetical net edge of **one basis point**, 80% power, two-sided family error 5% across five comparisons, and observed net-return standard deviation s in basis points. The approximate count is the ceiling of [(2.576 + 0.842) × s]². Dependence reduces effective observations. The raw number of calls does not establish adequate independent power.

## Reproduction and storage

Open [the hosted notebook](https://colab.research.google.com/drive/1QeaDJWRbDRTu_6W0ThlRQlXIfgKRH9c1) or upload [the source-only copy](InsightAxis-Phase1.ipynb) in a fresh free CPU session. The notebook contains its own source and no embedded observations. The archive reader writes monthly Parquet partitions and short boundary buffers under `/content/InsightAxis-Phase1/monthly` on the hosted machine. The export cell containing `save_cloud()` checks for a mounted Drive and, when present, writes a timestamped archive to `My Drive/InsightAxis-Phase1` and checks every member. A VM without Drive is temporary. Summary exports use a fixed CSV allowlist. No per-call predictions, candle rows, labels or model files are included.

`python build.py` rebuilds the code-only notebook. `python verify.py` checks the downloaded aggregate tables using the Python standard library. The phase directory contains no local training workflow.
