# InsightAxis Phase 5

## Did waiting for confidence help?

**0 of 15 trading comparisons passed all conditions.** Each market and horizon used a separate earlier month to calibrate the probabilities, followed by another month to decide when to call. The next month measured performance. The model could sit out an entire month.

The hourly, four-hour and daily tests overlap in time. Read them separately. The pooled figures count all eligible cases across markets at each horizon. One basis point (bp) is 0.01%.

|Target|Calls|Hit rate|Coverage|Net bp per call|95% range|
|---|---:|---:|---:|---:|---|
|1h|662|48.64%|0.51%|-12.06|-16.45 to -8.64|
|4h|1,197|45.70%|3.73%|-12.72|-16.71 to -8.93|
|24h|1,605|44.05%|32.07%|-15.23|-23.39 to -7.25|

Hit rate counts first touches in the direction called. Coverage is the share of eligible cases with a call. No-trade decisions receive no credit in the hit rate. Net returns include an assumed 0.10% round-trip fee, 0.01% slippage each way and signed funding. Missing funding excludes a trade from net returns only.

- **1h.** The same model without a confidence cutoff called 91.05% of cases and earned -11.65 bp per priced trade. Selective calls made money in 7 of 81 months. The margin over the best control (cash) was -0.06 bp per available priced opportunity, with a 95% range of -0.09 to -0.04.
- **4h.** The same model without a confidence cutoff called 96.37% of cases and earned -11.65 bp per priced trade. Selective calls made money in 9 of 81 months. The margin over the best control (cash) was -0.47 bp per available priced opportunity, with a 95% range of -0.64 to -0.32.
- **24h.** The same model without a confidence cutoff called 98.28% of cases and earned -10.95 bp per priced trade. Selective calls made money in 21 of 81 months. The margin over the best control (cash) was -4.88 bp per available priced opportunity, with a 95% range of -7.51 to -2.26.

## Probability quality

Lower Brier scores mean probabilities were closer to outcomes. The scores cover all three classes, including no trade. Better probabilities alone do not imply profitable trading.

|Target|Before|After|Change, 95% range|
|---|---:|---:|---|
|1h|0.60525|0.60366|-0.00246 to -0.00078|
|4h|0.59053|0.59022|-0.00121 to +0.00059|
|24h|0.60636|0.61000|+0.00002 to +0.00726|

## Volatility for risk planning

We compared the typical size of the forecast error in bp. HAR uses the past day, five days and 22 days. Shallow LightGBM also sees recent hourly activity in prices and calendar information. A positive gain favors the trees. Support requires a positive paired lower limit, a Holm-adjusted shuffle p-value at most 0.05 and sufficient market history.

|Target|HAR error|Tree error|Gain, 95% range|Supported|
|---|---:|---:|---|---|
|1h|19.38|18.69|0.32 to 1.02|yes|
|4h|36.42|34.97|0.55 to 2.24|yes|
|24h|79.87|82.36|-5.63 to 0.32|no|

A volatility forecast can scale a proposed stop distance and position size in opposite directions. These tests measured forecast error only. They do not establish that changing stops or sizing improves trading results.

## Market results

|Market|Calls|Hit rate|Coverage|Net bp|95% range|Pass|
|---|---:|---:|---:|---:|---|---|
|BTC 1h|282|52.48%|0.48%|-8.10|-10.36 to -4.52|no|
|ETH 1h|369|46.07%|0.63%|-14.80|-22.66 to -8.86|no|
|XAU 1h|7|57.14%|0.11%|-6.58|n/a to n/a|no|
|XAG 1h|4|0.00%|0.08%|-47.90|n/a to n/a|no|
|BTC 4h|291|44.33%|1.99%|-16.09|-24.32 to -7.87|no|
|ETH 4h|843|46.03%|5.78%|-11.92|-16.53 to -7.52|no|
|XAU 4h|0|n/a|0.00%|n/a|n/a to n/a|no|
|XAG 4h|63|47.62%|4.81%|-7.84|-16.66 to 3.61|no|
|BTC 24h|766|42.69%|33.33%|-17.96|-27.80 to -7.86|no|
|ETH 24h|781|44.43%|33.99%|-14.31|-27.69 to -1.01|no|
|XAU 24h|6|66.67%|2.64%|8.24|-39.18 to 52.32|no|
|XAG 24h|52|55.77%|28.73%|8.50|-20.19 to 36.60|no|

**History and limitations.** All findings are exploratory. Binance USD-M BTC and ETH launched September 9 and November 29, 2019. Both minute histories start December 31, 2019. Gold launched January 5, 2026 and silver January 7. Both have insufficient history. December 30, 2026 UTC is the last included day. The archive assumes completed exchange minutes were observable. Historical publication timing remains imperfect, especially for positioning data.

Intervals use 3,000 synchronized seven-day block resamples. Missing limits mean fewer than 95% of draws were usable. We refit on 319 weekly block permutations. Holm correction covers 15 comparisons in each separate question. Non-overlapping labels do not guarantee independence. The power check uses occupied seven-day clusters as a conservative proxy. Required sample sizes assume stable variance and 80% power.

## Reading the Drive folder

- direction.csv and risk.csv contain all uncertainty, power and decision fields. independent_for_1bp gives the planning count. required_positive applies only to positive sample means.
- comparisons.csv lists every control on identical opportunities and includes break-even gross win rates. The paired margin counts cash as zero. Timeouts pay the actual return. Same-minute double hits lose either way.
- calibration.csv, reliability.csv and risk-bins.csv summarize confidence and volatility. Folds, monthly returns, leakage checks, null trials and the experiment ledger are separate tables.
- PLAN.txt records the design. sources.json and manifest.json identify the inputs and verify saved files. The training and predictions folders contain monthly Parquet partitions. This run ends after Phase 5.
