# InsightAxis · Phase 1 results

**No model passed.** The research model got 52.15% of 136,915 one-hour calls right. The simpler hourly logistic baseline got 52.16% right. A correct call did not earn enough on average to cover costs. Mean net return was **−11.47 basis points per call** (−0.1147%) across 134,242 calls with known funding. The paired seven-day bootstrap gave a 95% interval of **−11.86 to −11.08 bp**.

[Completed Colab notebook](https://colab.research.google.com/drive/1QeaDJWRbDRTu_6W0ThlRQlXIfgKRH9c1) · [All scores](report/scores.csv) · [Methods](METHODS.md) · [Experiment log](report/experiments.csv) · [Aggregate ZIP](InsightAxis-Phase1-Report.zip)

## What was compared

For every market, the model forecast an hour's direction 60 minutes before it opened. It learned from half-hourly starts, downweighting overlapping labels. Each month, only previously settled forecasts determined whether to use the most recent six months or all history. The hourly logistic control used the same five return signs on non-overlapping hours. All seven approaches used the same hourly test calls. The research model is separate from the live engine.

**Direction accuracy, %** · 60-minute lead and horizon. Previous uses the last completed hour. Momentum uses four hours.

| Market | Calls | Research model | Majority | Always up | Previous | Momentum | Hourly logistic | Non-up |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BTCUSDT | 61,214 | 52.550 | 50.595 | 50.595 | 47.716 | 47.455 | 52.552 | 49.405 |
| ETHUSDT | 61,129 | 51.959 | 50.564 | 50.564 | 48.407 | 48.026 | 52.047 | 49.436 |
| XAUUSDT* | 7,934 | 50.517 | 49.723 | 49.496 | 48.790 | 48.210 | 50.517 | 50.504 |
| XAGUSDT* | 6,638 | 52.094 | 51.612 | 47.394 | 49.428 | 49.488 | 51.506 | 52.606 |
| **Pooled** | **136,915** | **52.146** | **50.580** | **50.362** | **48.170** | **47.852** | **52.158** | **49.638** |

**Mean net return, basis points per priced call** · Assumed round-trip taker fees of 0.10%, assumed slippage of 0.01% per side and signed funding at entry. One basis point is 0.01%. Break-even applies to the research model's observed payoffs on correct and incorrect calls.

| Market | Priced | Research model | Majority | Always up | Previous | Momentum | Hourly logistic | Non-up | Break-even accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| BTCUSDT | 60,494 | −11.44 | −11.58 | −11.58 | −12.60 | −12.59 | −11.40 | −12.42 | 67.29% |
| ETHUSDT | 60,409 | −11.49 | −11.40 | −11.40 | −12.88 | −12.03 | −11.39 | −12.60 | 63.06% |
| XAUUSDT* | 7,210 | −12.36 | −12.05 | −12.45 | −11.50 | −12.19 | −12.04 | −11.55 | 86.35% |
| XAGUSDT* | 6,129 | −10.51 | −12.19 | −13.13 | −12.05 | −13.78 | −10.80 | −10.87 | 65.26% |
| **Pooled** | **134,242** | **−11.47** | **−11.55** | **−11.62** | **−12.64** | **−12.37** | **−11.40** | **−12.38** | **65.35%** |

\* **Insufficient history** for both metals. The pooled estimate weights each call equally and is dominated by crypto. Pooled balanced accuracy was 52.10% and Brier loss was 0.249354. The accuracy interval was 51.85% to 52.46%. Across all calls, gross return averaged +0.56 bp and fell to −11.44 bp after fees and slippage alone. Actual slippage, fills, publication lags and funding allocation around settlement boundaries remain uncertain.

## Why the model failed

- **Return and comparison.** All four markets had negative net returns, including the upper end of each 95% interval. The model trailed the best pooled baseline by 0.068 bp per priced call. The paired 95% interval for the difference, reselecting the best baseline in each of 3,000 draws, was −0.503 to +0.150 bp.
- **Consistency.** Zero of 83 pooled months with funding coverage were profitable, against a 70% requirement. Even the best month, June 2021, lost 5.86 bp per priced call. Dropping it gave −11.53 bp. [Monthly results](report/months.csv)
- **Placebos.** The final data set had 100 complete block shuffles with model selection repeated. The pooled one-sided p-value was 0.238 before correction and 1.000 after correcting for five comparisons. Silver's 0.030 became 0.149. No market cleared 0.05 after correction. These conclusions also hold if both archive passes are counted. [Null results](report/placebo.csv)
- **Power.** There is no positive edge to claim. For a hypothetical +1 bp net return, the pooled estimate requires about 62,079 independent calls at 80% power. The market estimates are 49,093 for BTC, 82,016 for ETH, 10,025 for gold and 54,968 for silver. Shared dates and market dependence make raw counts an unsafe substitute for independent calls. [Power calculations](report/power.csv)

## Coverage and known gaps

| Contract | Binance launch | First archived minute, UTC | First eligible target, UTC | History |
|---|---|---|---|---|
| BTCUSDT | [2019-09-09](https://www.binance.com/en/blog/all/421499824684900979) | 2019-12-31 00:00 | 2019-12-31 13:00 | Exploratory |
| ETHUSDT | [2019-11-29](https://www.binance.com/en/support/announcement/detail/360036964392) | 2019-12-31 00:00 | 2019-12-31 13:00 | Exploratory |
| XAUUSDT | [2026-01-05](https://www.binance.com/en/support/announcement/detail/ecf7318c0d434c339e80878588e700d0) | 2026-01-01 00:00 | 2026-01-05 18:30 | **Insufficient history** |
| XAGUSDT | [2026-01-07](https://www.binance.com/en/support/announcement/detail/ecf7318c0d434c339e80878588e700d0) | 2026-01-07 10:00 | 2026-01-12 12:00 | **Insufficient history** |

The last included minute was December 30, 2026 at 23:59 UTC. The first eligible target is the first usable training example. Scoring began in January 2020 for crypto and February 2026 for metals. Gold's archive has rows before public trading started. None passed the past-only activity screen before launch. The crypto archive lacks earlier 2019 files. The official API returned HTTP 451 to the hosted runtime. No substitute prices were used.

All issued calls had target prices. **2,673 calls lacked reliable funding**, comprising 2,665 December 2026 calls and eight June metal calls. They count toward direction accuracy and gross return only, including the fee-and-slippage sensitivity. December lost 11.59 bp before funding. The funding API returned HTTP 451 for all four December requests. No missing rate was treated as zero. [Source receipts](report/sources.csv) · [Coverage](report/coverage.csv) · [Scored counts](report/diagnostics.csv)

## Audit and storage

Colab ran on the free hosted CPU. Six test groups passed, and separate checks reconciled 190 monthly refreshes and all 35 comparisons. [Fold timing](report/folds.csv) · [Tests](checks.py) · [Code-only notebook](InsightAxis-Phase1.ipynb)

The [ledger](report/experiments.csv) continues after Phase 0's six entries. Trial 9 stopped at a diagnostics container error. After correction, trial 12 and its 100 placebos used the monthly archive plus December 2026 daily files. Trials 113–114 identified and added December 31, 2019 for both crypto contracts and rebuilt the January lookbacks. Trial 115 and its 100 placebos, through trial 215, supply the final tables. Both passes used the same specification and seeds. They are not 200 independent shuffles. The notebook prints both comparisons in order. Use the later one.

All 8,403,240 candle records were processed on Colab. The runtime held 194 monthly Parquet partitions and 194 short lookback files. Drive was not mounted at export, so those files are temporary. The saved notebook can rebuild them. The local package contains source and aggregate reports only. The report ZIP matched the displayed SHA-256 `2865eade259f10104380994ca5d8d4475eced1a047b941619a28422b9263d362`.

**Stopped after Phase 1.** All history was previously seen. No live model changes, frozen forward-test access or later-phase experiments.
