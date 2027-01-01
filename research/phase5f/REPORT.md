# Phase 5F | Can lower costs or recalibration rescue these calls?

**No candidate can pass all five conditions at any nonnegative fee and slippage on the same calls.** The personal Binance fee tier and slippage were unavailable. Exact personal returns remain pending. The cost bound still resolves the pass decision.

[Offline cost calculator](costs.html) · [Primary scores and pending rows](scores.csv) · [Monthly cost bounds](cost_limits.csv) · [Controls](comparisons.csv) · [Notebook](InsightAxis-Phase5F.ipynb)

## Matched execution costs

Each row keeps the original decisions, entry times, barriers and exits. Funding is included in both columns. The 12 bp benchmark assumes a 10 bp round-trip fee and 2 bp total slippage. The zero column removes both charges to compute an upper bound. It does not estimate account costs. One basis point (bp) is 0.01%.

| Hold | Calls | Net bp per call at 12 bp | 95% interval | Net bp before fees and slippage | Positive months at 12 bp | Maximum positive months |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 hour | 2,231 | −8.32 | −11.89 to −4.74 | +3.68 | 13/81 | 26/81 |
| 4 hours | 3,511 | −10.13 | −13.54 to −6.61 | +1.87 | 18/81 | 41/81 |
| 1 day | 2,994 | −14.58 | −21.16 to −7.68 | −2.58 | 25/81 | 40/81 |
| Hourly recalibration | 175 | −8.60 | −18.41 to +2.87 | +3.40 | 1/81 | 4/81 |

For a constant personal round-trip cost of C bp, subtract C from the fifth column. For each month, subtract C times its priced calls from the zero-cost monthly result. Even variable nonnegative charges can only reduce the number of profitable months. All pooled rows need 57 positive months. The same check failed in every individual market. Rebates that make total cost negative, changes to fill eligibility and new decision thresholds fall outside this comparison.

## What the forecasts learned

On 166,650 opportunities the study evaluated the hypothetical long and short separately, including rejected opportunities. The original selected calls overstated average net payoff by 13.70, 16.69 and 37.57 bp at one hour, four hours and one day. A common change to assumed and realized costs leaves that discrepancy unchanged. At the daily horizon first-touch gains contributed +74.72 bp per call, adverse touches −78.80 and timeouts +1.01. Even before fees the gross result was negative.

The advance rule required a positive rank correlation in at least five of seven years for each of BTC long, BTC short, ETH long and ETH short. The weakest of those four series had five positive years for hourly predictions, two for four-hour predictions and one for daily predictions. The hourly median correlations were only 0.009–0.014. The screen is exploratory and gives no significance claim. Gold and silver have insufficient history.

The hourly follow-up estimated each side's average payoff by fixed score band from earlier test months only. It required three prior months and 50 priced cases in the band, with 50 zero-payoff prior observations. All 175 calls were in ETH. The model stayed silent in the other three markets. No further bands or thresholds were tried.

[Annual ranks](annual_rank.csv) · [Score bands](bands.csv) · [Attribution](attribution.csv) · [Ranking screen](screen.csv) · [Matched monthly results](monthly.csv)

## Audit

The [initial design](PLAN.txt) retained the 303 past comparisons and reserved 30 more. After the ranking screen, the [hourly supplement](recalibration-plan.txt) added ten slots. The final [registry](registry.csv) contains 343 entries, with 20 personal-cost slots reserved at conservative p=1 and no personal score reported. The primary result remains the nomination benchmark. The zero-cost bound is diagnostic only.

All 20 primary comparisons failed all five gates. No positive lower 95% net interval, paired advantage over the strongest controls on both denominators, 70% positive months with a positive remainder after the best month, corrected placebo success or adequate power was found. Bounds use 3,000 synchronized seven-day resamples. After 199 full weekly block refits, the smallest possible adjusted p-value even with zero further exceedances through 6,999 shuffles was 0.49. The registered futility rule stopped there. The registry records conservative 1 values for incomplete tests. Occupied weeks proxy independent calls for 80% power at family-adjusted significance.

The study ends on December 30, 2026 UTC and uses previously examined history. The original forecast archive was checked against the refits. The verifier independently recreates hourly calibration decisions and monthly cost bounds. The live engine and frozen forward sample remain untouched.

## Reproduction

Use Python 3.13 and the [research dependencies](../requirements.txt). Keep the original private Phase 5 and 5B Drive archive in Downloads. Run from the phase5f directory. The bundle contains code and aggregate outputs. Raw data remain local.

~~~text
python refit.py
python diagnostics.py
python hourly.py
python score.py
python verify.py
python calculator.py
~~~

For a documented personal scenario, score.py accepts --fee and --slippage together or --total alone, all in round-trip bp excluding funding. Run verify.py after scoring. A new scoring run replaces derived tables. The calculator works offline without the raw data.

## Next research decision

Stop tuning this payoff score. The proposed Phase 5G starts with an availability and timestamp audit for independent spot trade flow. Only if it adds a genuinely different signal should a new comparison against perpetual flow be registered. No Phase 5G or Phase 6 run has started.
