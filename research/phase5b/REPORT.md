# InsightAxis | Phase 5B

## No economic edge established

The 60-minute-ahead forecasts did not establish a profitable strategy after costs. Of 30 adaptive comparisons, 0 met all five requirements. The historical sample is exploratory. No candidate is approved for deployment.

## Pooled results

At each horizon the models could buy, sell or stay silent. A silent decision earns zero. One basis point (bp) is 0.01%. The last two columns give net bp per remaining priced call. The confidence intervals use 3,000 paired seven-day block resamples.

| Horizon | Policy | Priced calls | Hit % | Coverage % | Net bp/call | 95% interval | Net bp/opportunity | Positive months | Ex best month | Ex best year |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | LightGBM | 51 | 56.86 | 0.039 | -2.64 | -12.62 to 11.39 | -0.0010 | 5/81 | -4.05 | -5.30 |
| 1h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| 1h | Silence | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| 1h | Phase 5 | 662 | 48.64 | 0.511 | -12.06 | -16.27 to -8.49 | -0.0616 | 7/81 | -12.35 | -11.94 |
| 4h | LightGBM | 424 | 42.45 | 1.320 | -16.32 | -25.33 to -6.48 | -0.2155 | 12/81 | -17.05 | -16.84 |
| 4h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| 4h | Silence | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| 4h | Phase 5 | 1,197 | 45.70 | 3.727 | -12.72 | -16.55 to -8.95 | -0.4741 | 9/81 | -12.95 | -14.25 |
| Daily | LightGBM | 1,249 | 43.88 | 24.960 | -13.44 | -23.21 to -3.50 | -3.3546 | 25/81 | -15.11 | -16.63 |
| Daily | Logistic | 658 | 39.67 | 13.149 | -26.77 | -40.01 to -14.53 | -3.5203 | 18/81 | -29.79 | -35.94 |
| Daily | Silence | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| Daily | Phase 5 | 1,605 | 44.05 | 32.074 | -15.23 | -24.31 to -6.80 | -4.8839 | 21/81 | -16.40 | -17.58 |

The hourly tree model reduced the loss per opportunity relative to Phase 5 by trading very rarely. Its hit rate was above half, but its net return per call was negative. At four hours and daily its entire pooled interval was negative. Logistic regression issued no intraday calls and lost money on daily calls. No pooled strategy beat cash.

## Five pass conditions

| Requirement | Adaptive comparisons passing |
|---|---:|
| Positive net return with a positive lower 95% bound | 0 / 30 |
| Positive lower paired margin over the strongest control | 0 / 30 |
| At least 70% positive months and profitable without the best month | 0 / 30 |
| Holm-adjusted placebo p at most 0.05 | 0 / 30 |
| Enough independent calls for the observed gain | 0 / 30 |

## What limited the evidence

Only gold had positive adaptive averages, on 3 four-hour tree calls, 10 daily tree calls and 1 daily logistic call. Gold and silver have insufficient history. Removing the only test year leaves no metal observations. A dash means there were no applicable trades or at least one bootstrap draw had no priced trades, so a full interval was unavailable. Such intervals cannot pass.

There were 100 synchronized placebo reruns. The smallest possible unadjusted p was 1/101. Holm correction over 150 related tests requires the smallest p to be at most 0.05/150, so this budget could not establish significance. Profitability, baseline and consistency tests also failed independently. All prior history remains exploratory. Only genuinely new validation could confirm an edge.

The power estimate assumes independent returns and 80% power at a two-sided family level of 5%. Occupied weeks are an imperfect proxy. For a gain of 1 bp, pooled hourly LightGBM needed an estimated 39365 independent calls. Its observed calls occupied only 16 weeks. The detailed table reports each measurable requirement. Negative means have no positive effect to power and a single observation cannot estimate dispersion.

## By market

| Market | Horizon | Policy | Priced calls | Hit % | Coverage % | Net bp/call | 95% interval | Net bp/opportunity | Positive months | Ex best month | Ex best year |
|---|---|---|---|---|---|---|---|---|---|---|---|
| BTC | 1h | LightGBM | 20 | 65.00 | 0.034 | -3.31 | – | -0.0011 | 1/81 | -9.43 | -3.31 |
| BTC | 1h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| BTC | 1h | Phase 5 | 282 | 52.48 | 0.479 | -8.10 | -10.33 to -4.50 | -0.0388 | 3/81 | -8.68 | -8.10 |
| BTC | 4h | LightGBM | 80 | 36.25 | 0.548 | -21.98 | -40.74 to -8.24 | -0.1205 | 2/81 | -23.14 | -23.14 |
| BTC | 4h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| BTC | 4h | Phase 5 | 291 | 44.33 | 1.994 | -16.09 | -24.13 to -8.31 | -0.3207 | 4/81 | -18.82 | -16.23 |
| BTC | Daily | LightGBM | 450 | 42.67 | 19.582 | -16.38 | -29.00 to -3.97 | -3.2073 | 15/81 | -18.46 | -18.76 |
| BTC | Daily | Logistic | 198 | 41.92 | 8.616 | -21.22 | -39.86 to -3.17 | -1.8284 | 11/81 | -23.76 | -21.22 |
| BTC | Daily | Phase 5 | 766 | 42.69 | 33.333 | -17.96 | -28.37 to -7.94 | -5.9855 | 13/81 | -20.41 | -20.10 |
| ETH | 1h | LightGBM | 31 | 51.61 | 0.053 | -2.21 | -16.86 to 20.94 | -0.0012 | 5/81 | -4.56 | -6.72 |
| ETH | 1h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| ETH | 1h | Phase 5 | 369 | 46.07 | 0.627 | -14.80 | -22.54 to -8.66 | -0.0928 | 4/81 | -14.90 | -14.83 |
| ETH | 4h | LightGBM | 319 | 44.83 | 2.186 | -13.75 | -24.45 to -1.71 | -0.3005 | 10/81 | -14.67 | -14.38 |
| ETH | 4h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/81 | – | – |
| ETH | 4h | Phase 5 | 843 | 46.03 | 5.776 | -11.92 | -16.50 to -7.69 | -0.6886 | 6/81 | -12.24 | -12.06 |
| ETH | Daily | LightGBM | 750 | 44.93 | 32.637 | -10.72 | -24.78 to 3.78 | -3.5001 | 20/81 | -13.46 | -17.50 |
| ETH | Daily | Logistic | 415 | 38.55 | 18.059 | -28.69 | -46.33 to -11.01 | -5.1816 | 11/81 | -33.67 | -45.45 |
| ETH | Daily | Phase 5 | 781 | 44.43 | 33.986 | -14.31 | -27.92 to 0.29 | -4.8634 | 16/81 | -16.38 | -17.50 |
| XAG | 1h | LightGBM | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAG | 1h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAG | 1h | Phase 5 | 4 | 0.00 | 0.076 | -47.90 | – | -0.0363 | 0/9 | -47.90 | – |
| XAG | 4h | LightGBM | 22 | 22.73 | 1.681 | -36.36 | – | -0.6116 | 0/9 | -36.36 | – |
| XAG | 4h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAG | 4h | Phase 5 | 63 | 47.62 | 4.813 | -7.84 | -16.74 to 4.13 | -0.3777 | 1/9 | -12.58 | – |
| XAG | Daily | LightGBM | 39 | 35.90 | 21.547 | -35.44 | -76.99 to 21.06 | -7.6373 | 1/8 | -43.08 | – |
| XAG | Daily | Logistic | 44 | 38.64 | 24.309 | -35.16 | -78.82 to 14.24 | -8.5484 | 2/8 | -42.15 | – |
| XAG | Daily | Phase 5 | 52 | 55.77 | 28.729 | 8.50 | -20.88 to 38.04 | 2.4420 | 4/8 | 2.56 | – |
| XAU | 1h | LightGBM | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAU | 1h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAU | 1h | Phase 5 | 7 | 57.14 | 0.107 | -6.58 | – | -0.0071 | 0/9 | -6.58 | – |
| XAU | 4h | LightGBM | 3 | 100.00 | 0.186 | 7.85 | – | 0.0146 | 1/9 | – | – |
| XAU | 4h | Logistic | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAU | 4h | Phase 5 | 0 | – | 0.000 | – | – | 0.0000 | 0/9 | – | – |
| XAU | Daily | LightGBM | 10 | 50.00 | 4.405 | 0.95 | – | 0.0417 | 1/8 | -6.87 | – |
| XAU | Daily | Logistic | 1 | 100.00 | 0.441 | 40.78 | – | 0.1796 | 1/8 | – | – |
| XAU | Daily | Phase 5 | 6 | 66.67 | 2.643 | 8.24 | – | 0.2179 | 2/8 | -0.21 | – |

## Reproduction and audit

Free hosted Colab CPU. The separate notebook uses the Phase 5 archive dated 20261231-192139. All 192 monthly training panels and 180 prediction panels passed source checksums. BTC and ETH use January 2020 onward, metals January 2026 onward where available. The last included day is December 30, 2026 UTC. No frozen data or production code is required. The original source assumes that completed exchange candles were available at close. Historical feed latency cannot be established from the archive.

The models use 31 archived features and up to six fit months. Each side has its own regression. The logistic model combines its probability of a positive return with fit-only average gains and losses. The preceding month selects the cutoff against silence. Trading costs assume 10 bp taker round trip, 1 bp slippage each side and signed funding. Double touches lose, timeouts settle at actual returns and unpriced outcomes are excluded from economics. Accuracy measures first-touch direction on issued calls. Coverage uses all eligible cases.

We matched all 538 evaluation folds and 135 historical control summaries. An initial audit expected 540 folds and halted before fitting. Two metal daily folds were unavailable. The exact market, horizon and month comparison then passed. The original ledger preserves the interruption. No folds were fabricated. Each placebo re-estimates both models and thresholds. The reference returns are from the corresponding archived Phase 5 refits, synchronized by calendar block and run number. The best control is selected again in each draw.

The comparisons table includes every original baseline, plus ungated Phase 5, always short and cash. Paired differences cover each adaptive policy against all nine controls. The registry and results include silent and fixed-cutoff alternatives. The five gates apply to the adaptive policies. The monthly and yearly files use summed bp, with counts for conversion to per-trade figures. The checkpoints record every validation score, chosen threshold index and test payoff by run. Index 0 means silence, then 10, 5 and 0 bp.

Research stops at Phase 5B.
