# Phase 3 · Six feature additions

**No reliable edge emerged.** Relative to the matched returns model, the full set reduced the daily loss by 2.26 bp per opportunity. It still lost 11.29 bp per trade. Hourly flow helped per opportunity while reducing trade coverage. Across the pooled sample, all three final intervals were entirely below zero. None of the 105 reported comparisons cleared the economic conditions.

Daily silver was the exception worth checking. It earned 6.33 bp per trade over 184 priced trades, with 8 profitable months out of 10. Its 95% interval ran from −11.71 to +24.93 bp, and its paired advantage over the strongest baseline also included zero. Silver has insufficient history. The positive average cannot support a live change.

[Combined Colab source](InsightAxis-Phases-2-3.ipynb) · [Methods and sources](METHODS.md) · [Availability](report/availability.csv) · [Experiment log](report/experiments.csv)

## What changed with each group

Each entry shows the change in net basis points per priced opportunity from the preceding design. Positive numbers indicate smaller losses or larger gains. The first row is the matched model's level. The next six use the same expanding logistic optimizer. The BTC lead applies only to ETH and the macro inputs only to metals. Unaffected markets carry their prior forecasts into the pooled calculation.

| Group | 1h | 4h | Daily |
| --- | ---: | ---: | ---: |
| Returns level | -10.89 | -11.94 | -12.90 |
| Flow and intensity | 0.29 | -0.13 | 1.07 |
| Funding and premium | 0.11 | 0.16 | 0.13 |
| Positioning | 0.00 | 0.06 | 0.36 |
| BTC lead | -0.01 | 0.02 | 0.32 |
| Calendar and scheduled Fed events | 0.07 | 0.39 | 0.41 |
| Dollar and auction yield | 0.02 | -0.05 | -0.04 |

The [per-market increments and paired intervals](report/scores.csv) include a separate row for every step. The returns row's delta against Phase 2 includes the change of optimizer. The six feature increments start after that row.

## Trading results

One basis point is 0.01%. Fees are the approved 0.10% round-trip assumption. Slippage is assumed at 0.01% per side. Signed funding is charged or credited while held. Accuracy includes no-trade labels. Coverage measures the share traded. Gross wins and break-even use priced trades and the observed payoff distribution. The last column estimates the independent trades required to detect +1 bp at 80% power with family correction. Raw trade counts overstate independence.

| Horizon/market | Priced-trades | Accuracy% | Coverage% | Win% | Break-even% | Net-bp/trade | 95%-range | Required |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | 54,537 | 43.93 | 90.19 | 50.57 | 72.22 | -11.59 | -11.89 to -11.31 | 18,966 |
| 1h ETH | 58,381 | 44.83 | 96.59 | 50.40 | 67.56 | -11.64 | -11.96 to -11.30 | 30,118 |
| 1h XAU† | 3,878 | 50.18 | 48.93 | 49.87 | 86.79 | -12.04 | -12.69 to -11.41 | 6,147 |
| 1h XAG† | 4,543 | 47.17 | 68.50 | 51.00 | 72.85 | -11.32 | -12.05 to -10.56 | 15,740 |
| 1h pooled | 121,339 | 44.86 | 89.56 | 50.48 | 69.95 | -11.62 | -11.85 to -11.39 | 23,801 |
| 4h BTC | 14,035 | 44.86 | 92.84 | 50.00 | 61.95 | -12.27 | -13.25 to -11.34 | 67,121 |
| 4h ETH | 14,652 | 44.75 | 96.97 | 49.49 | 58.92 | -12.71 | -13.89 to -11.53 | 112,374 |
| 4h XAU† | 1,438 | 54.89 | 72.60 | 50.76 | 74.97 | -11.53 | -12.80 to -10.33 | 13,945 |
| 4h XAG† | 1,257 | 49.70 | 75.87 | 51.23 | 63.57 | -11.32 | -14.06 to -8.63 | 48,838 |
| 4h pooled | 31,382 | 45.63 | 92.67 | 49.85 | 60.66 | -12.40 | -13.15 to -11.65 | 85,078 |
| 1d BTC | 2,393 | 44.06 | 95.07 | 49.56 | 55.08 | -14.45 | -20.31 to -8.85 | 388,382 |
| 1d ETH | 2,452 | 45.13 | 97.50 | 50.16 | 52.89 | -9.61 | -16.75 to -2.26 | 702,290 |
| 1d XAU† | 229 | 44.00 | 76.33 | 52.84 | 61.42 | -10.34 | -18.13 to -2.23 | 76,430 |
| 1d XAG† | 184 | 53.88 | 75.10 | 58.70 | 56.27 | 6.33 | -11.71 to 24.93 | 344,363 |
| 1d pooled | 5,258 | 44.97 | 94.28 | 50.30 | 54.09 | -11.29 | -16.10 to -6.52 | 519,768 |

† Gold and silver have **insufficient history**. BTC and ETH launched on September 9 and November 29, 2019. Both minute histories start December 31, 2019. Gold launched January 5, 2026 and silver January 7. Gold's January 1 archive prefix failed the activity screen before launch. [Contract dates and primary sources](../phase1/README.md) give the archive details. The final included day is December 30, 2026 UTC. All results are exploratory.

## Basis points per priced opportunity

Abstentions earn zero. Previous uses the last completed hour. Momentum uses four completed hours. Aligned logistic uses return signs and non-overlapping examples. Cash always abstains.

| Horizon/market | Phase3 | Matched | Phase2 | Majority | Up | Previous | Momentum | Aligned-logit | Down | Cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | -10.45 | -11.48 | -11.64 | -11.81 | -12.26 | -12.70 | -12.08 | -11.47 | -11.78 | 0.00 |
| 1h ETH | -11.24 | -11.43 | -11.53 | -11.77 | -12.40 | -12.52 | -11.90 | -11.57 | -11.66 | 0.00 |
| 1h XAU† | -5.89 | -2.34 | -2.38 | -1.02 | -12.36 | -12.08 | -12.08 | -2.21 | -11.66 | 0.00 |
| 1h XAG† | -7.75 | -10.84 | -11.89 | -12.31 | -12.42 | -11.79 | -12.58 | -11.85 | -11.69 | 0.00 |
| 1h pooled | -10.41 | -10.89 | -11.06 | -11.18 | -12.33 | -12.54 | -12.02 | -10.99 | -11.72 | 0.00 |
| 4h BTC | -11.39 | -11.15 | -11.37 | -12.30 | -12.57 | -12.55 | -12.22 | -12.36 | -11.47 | 0.00 |
| 4h ETH | -12.33 | -13.08 | -13.20 | -12.89 | -12.55 | -13.15 | -11.38 | -12.03 | -11.54 | 0.00 |
| 4h XAU† | -8.37 | -11.18 | -11.06 | -11.94 | -12.94 | -11.71 | -12.00 | -11.54 | -11.08 | 0.00 |
| 4h XAG† | -8.59 | -9.75 | -10.60 | -12.48 | -14.33 | -12.75 | -13.24 | -11.96 | -9.67 | 0.00 |
| 4h pooled | -11.50 | -11.94 | -12.13 | -12.55 | -12.67 | -12.78 | -11.88 | -12.15 | -11.39 | 0.00 |
| 1d BTC | -13.74 | -12.92 | -15.38 | -10.21 | -14.67 | -13.83 | -16.32 | -15.80 | -9.33 | 0.00 |
| 1d ETH | -9.37 | -13.57 | -14.30 | -14.36 | -11.45 | -16.27 | -18.16 | -8.36 | -12.55 | 0.00 |
| 1d XAU† | -7.89 | -8.40 | -11.92 | -13.80 | -16.23 | -15.05 | -11.30 | -15.06 | -7.77 | 0.00 |
| 1d XAG† | 4.75 | -11.31 | -9.89 | -14.28 | -20.93 | -24.52 | -21.66 | -8.21 | -3.07 | 0.00 |
| 1d pooled | -10.64 | -12.90 | -14.47 | -12.46 | -13.58 | -15.47 | -17.12 | -12.07 | -10.42 | 0.00 |

## Three-class accuracy in percent

| Horizon/market | Phase3 | Matched | Phase2 | Majority | Up | Previous | Momentum | Aligned-logit | Down | Cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | 43.93 | 42.27 | 42.29 | 41.93 | 41.52 | 40.83 | 41.95 | 42.67 | 42.07 | 16.42 |
| 1h ETH | 44.83 | 44.68 | 44.39 | 44.22 | 43.49 | 43.35 | 44.17 | 44.46 | 44.29 | 12.22 |
| 1h XAU† | 50.18 | 42.37 | 42.56 | 44.27 | 26.87 | 27.62 | 27.74 | 42.64 | 28.37 | 44.76 |
| 1h XAG† | 47.17 | 35.48 | 37.36 | 36.71 | 36.50 | 36.92 | 36.31 | 36.56 | 36.86 | 26.63 |
| 1h pooled | 44.86 | 43.02 | 43.00 | 42.83 | 41.29 | 40.99 | 41.83 | 43.17 | 42.00 | 16.71 |
| 4h BTC | 44.86 | 44.63 | 44.39 | 43.32 | 43.57 | 43.55 | 44.01 | 43.47 | 43.85 | 12.58 |
| 4h ETH | 44.75 | 44.18 | 44.06 | 44.41 | 44.67 | 44.44 | 45.20 | 44.51 | 44.52 | 10.81 |
| 4h XAU† | 54.89 | 36.18 | 37.08 | 35.52 | 33.70 | 35.87 | 35.32 | 35.67 | 37.03 | 29.26 |
| 4h XAG† | 49.70 | 40.23 | 41.25 | 39.57 | 36.91 | 38.84 | 39.02 | 39.51 | 41.62 | 21.47 |
| 4h pooled | 45.63 | 43.72 | 43.66 | 43.16 | 43.16 | 43.27 | 43.79 | 43.28 | 43.64 | 13.20 |
| 1d BTC | 44.06 | 43.54 | 43.07 | 44.42 | 43.46 | 43.31 | 43.38 | 42.79 | 44.74 | 11.80 |
| 1d ETH | 45.13 | 44.29 | 45.09 | 44.73 | 45.65 | 43.90 | 44.10 | 45.57 | 44.25 | 10.10 |
| 1d XAU† | 44.00 | 40.33 | 37.67 | 37.67 | 37.00 | 38.00 | 39.67 | 35.33 | 42.00 | 21.00 |
| 1d XAG† | 53.88 | 42.04 | 42.04 | 37.14 | 37.96 | 36.33 | 36.73 | 38.78 | 44.49 | 17.55 |
| 1d pooled | 44.97 | 43.64 | 43.64 | 43.88 | 43.86 | 42.98 | 43.21 | 43.46 | 44.36 | 11.78 |

[All scores](report/scores.csv) · [Monthly results](report/months.csv) · [Fold audit](report/folds.csv) · [Observed and shuffled results](report/placebo.csv)

The paired intervals resample seven-day blocks together across markets. Each horizon used 100 full shuffled comparisons. The minimum corrected p-value exceeds 5% at that resolution. No significance claim is possible. The losses and uncertainty independently rule out a pass.
