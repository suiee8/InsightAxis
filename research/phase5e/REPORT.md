# Phase 5E | Can forecast volatility improve trade selection?

**No candidate qualified for Phase 6.** The new rule reduced the average loss per trade compared with Phase 5 in the pooled results. It took enough extra trades that the average loss per opportunity grew at all three horizons. None of the 15 comparisons cleared any of the five gates.

## Pooled calls

| Hold | Calls | Coverage | First-touch accuracy | Expected net bp | Realized net bp | 95% interval | Profitable months |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 hour | 2,231 | 1.72% | 46.21% | +5.38 | −8.32 | −11.89 to −4.74 | 13/81 |
| 4 hours | 3,511 | 10.93% | 45.09% | +6.55 | −10.13 | −13.54 to −6.61 | 18/81 |
| 1 day | 2,994 | 59.83% | 43.32% | +23.00 | −14.58 | −21.16 to −7.68 | 25/81 |

One basis point (bp) is 0.01%. Expected and realized net returns are averages per priced call. Horizons overlap. The test used 166,650 eligible entries in 538 market, month and horizon combinations through December 30, 2026 UTC. History had already been examined. Historical release times and execution costs may differ from actual conditions.

## What went wrong

The policy was too optimistic about the calls it selected. Even the daily forecast, which predicted the largest average gain, lost 3.07 bp gross per call before costs. The hourly and four-hour gross returns averaged +3.33 and +1.33 bp. After signed funding, they could cover at most 3.68 and 1.87 bp of round-trip costs on average in this sample. The study assumed a 10 bp round-trip taker fee and 2 bp total slippage.

| Hold | Phase 5E net bp per opportunity | Change vs original Phase 5 | Paired 95% interval for change | Months with calls |
| --- | ---: | ---: | ---: | ---: |
| 1 hour | −0.143 | −0.082 | −0.149 to −0.018 | 47/81 |
| 4 hours | −1.108 | −0.634 | −1.049 to −0.239 | 75/81 |
| 1 day | −8.721 | −3.837 | −6.952 to −0.412 | 81/81 |

Silent decisions earn zero. The hourly rule still lacked enough active months to reach 57 profitable months. Higher coverage on the other two horizons left that gate mathematically possible, but the trades lost money too often. All 12 pooled volatility and return-agreement groups lost money after costs. Those groups are descriptive and were never used to choose a winner.

## Five unchanged conditions

1. **Positive net return with a positive lower 95% bound.** Twelve comparisons lost money, two made no calls and one had a positive mean. Daily silver averaged +0.88 bp over 102 calls, with an interval of −22.04 to +22.24 bp. Both metals have insufficient history.
2. **Beat the strongest baseline.** No comparison met both paired lower-bound requirements. Each of 3,000 shared seven-day bootstrap draws reselected the best of 11 controls for all opportunities and matched calls. The controls include cash, the original selective and ungated models, majority, long, previous direction, momentum, returns logistic, short and both adaptive Phase 5B models.
3. **At least 70% profitable months and positive without the best month.** All months counted, including silent months. Daily silver had five positive months out of eight and needed six.
4. **Beat placebo after correction.** After 199 weekly block shuffles with full refits, even the most favorable case had nine exceedances. The best possible raw value after the full 6,399-shuffle budget was 10/6,400. The corresponding Holm lower bound across 303 tests was 0.4734, above 0.05. The registered futility rule ended the run. Unfinished tests carry conservative registry values of 1. The floor columns are bounds, not estimated p-values.
5. **Enough independent evidence.** Daily silver had calls in 30 distinct weeks. Its small positive mean and high dispersion implied an estimated 313,741 independent calls at 80% power. Occupied weeks are only a proxy. The scores also report planning counts for a +1 bp effect.

## Design and audit

The engine evaluated the full opportunity grid with 60 minutes of notice. Monthly expanding logistic probabilities used an earlier calibration slice. Six prior eligible months at most trained each risk forecast. The fixed shallow LightGBM model supplied one-hour and four-hour forecasts, and HAR supplied daily forecasts. Regimes combined volatility relative to the known barrier and agreement across five past return signs. The rule estimated the probability of reaching a barrier, losses from double touches, timeout returns and signed funding from prior months. Only the higher strictly positive expected net payoff triggered a call. The choice of risk model was informed by earlier historical results.

The audit checked Phase 5 probability and volatility forecasts, Phase 5B controls, train/test gaps and the time cutoff. A separate reconstruction rebuilt each expected payoff from prior-month totals and reproduced all 166,650 decisions. The 180 policy and control summaries reconcile with saved calls. No live model or forward sample was used or changed.

[Registered plan](PLAN.txt) · [Trial IDs](registration.csv) · [All scores](scores.csv) · [Controls](comparisons.csv) · [Regimes](regimes.csv) · [Monthly returns](monthly.csv) · [Full registry](registry.csv) · [Checks](checks.csv) · [Notebook](InsightAxis-Phase5E.ipynb)

## Reproduction

Use Python 3.13 with the packages in [requirements.txt](../requirements.txt). Run from the phase5e directory with the original private archive drive-download-20261231T213026Z-1-001.zip in Downloads. Its Phase 5 and Phase 5B monthly records stay outside the report bundle. The run regenerates local partitions and result files. The notebook runs the following commands.

~~~text
python -m unittest test_phase5e
python replay.py
python score.py
python verify.py
~~~

The next proposed diagnostic compares forecasts with outcomes across fixed payoff bands, including opportunities that the policy rejected. Test whether the ranking survives separate years before designing any recalibration. No Phase 5F trials have been registered.
