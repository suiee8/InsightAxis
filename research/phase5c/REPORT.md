# InsightAxis | Phase 5C

**No rule passed the five tests.** Of 78 registered comparisons, 61 lost money after costs, 12 had positive average returns and five had no priced calls. No return had a positive lower 95% bound. No rule beat the strongest control in both paired tests. All 78 adjusted p-values were 1.00. These results describe previously examined history through December 30, 2026. They cannot establish a new edge.

The study tested continuation after a pullback, reversal in a range, breakouts after compression, rebounds after heavy selling and declining open interest, reversals of crowded funding and ETH catch-up after a large move relative to BTC. Signals came one hour before entry. The fixed rules required no new model fit or threshold tuning.

Daily silver range reversals met the monthly consistency condition alone. The rule called 14.36% of opportunities and got 61.54% of 26 calls right. It averaged +35.79 bp per call, with a 95% interval from -12.43 to +85.72 bp. Six of eight months were positive and the mean stayed at +21.15 bp after removing the best month. Just 22 weeks contained a call, against an estimated 206 independent calls needed for the observed effect. Gold and silver each have insufficient history. Open interest and funding are proxies. No causal mechanism is established.

In the pooled tests only the rebound rule averaged a gain at one and four hours, with just five and two priced calls respectively. ETH catch-up lost 13.45, 15.39 and 31.62 bp per call over one hour, four hours and one day. The relative gap narrowed about half the time. Only the ETH leg was tested.

## How to read the files

- Phase5C-Report.pdf contains every rule and baseline by market and horizon. The comparisons.csv table contains the underlying 213 rows. A basis point is 0.01%. Net results assume a 10 bp taker round trip plus 1 bp slippage per side and signed historical funding. Missing funding excludes a call from return calculations. Timeouts earn the actual return and a two-barrier hit in the same minute loses in either direction.
- scores.csv gives 95% bounds, coverage, comparisons with descriptive reference states, results without the best month or year, and independent calls needed for both the observed positive mean and a +1 bp effect at 80% power. Occupied weeks approximate independent evidence. A blank bound indicates insufficient observations or a resample with no priced calls. No estimate of power is reported when the mean is nonpositive or dispersion cannot be estimated.
- paired_comparisons.csv compares all nine controls per priced opportunity and on matched calls. periods.csv separates year, month and prior volatility. relative_convergence.csv measures ETH versus BTC separately from outright ETH profit.
- The analysis used 3,000 shared seven-day bootstrap draws with baseline selection repeated, plus 4,999 synchronized weekly permutations and the actual ordering in placebos.parquet. The placebo statistic is net return per priced opportunity versus cash. The Holm correction in cumulative_registry.csv includes the 150 previous tests. No family reset or rule selection was applied.
- PLAN.txt and hypothesis_registry.csv contain the original registration. experiments.csv records the lifecycle under the original trial IDs. checks.csv covers 574 market, month and horizon combinations, including 538 test folds. The audit folder records the source hashes and fold boundaries. The training and predictions folders hold the monthly Parquet files. Some earlier names end in .parquet.parquet. Use the inventory in audit/phase5c-inputs.csv to resolve names.
- To reproduce, open the replay notebook in a fresh free Colab CPU session with the same private Drive inputs. A replay creates a separate folder. The hash manifest covers the files in the run, excluding the manifest itself.

Phase 5C ends here. No rule qualified for deployment.

The original attempt stopped during assembly. After a Python restart, the run checked the original plan hash and compared every existing partition with a reconstruction before filling the gaps. The interruption and restart reused the same 78 trial IDs. Pandas warned about the boolean activity flag during the synthetic future shock. All invariance checks passed.
