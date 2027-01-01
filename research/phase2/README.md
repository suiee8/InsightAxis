# Phase 2 · First-touch targets

**No horizon passed.** With the 60-minute lead, the model lost 11.62, 12.13 and 14.51 basis points per trade on the one-hour, four-hour and daily targets. The hourly model won 50.36% of priced trades before costs. It needed 70.32% at its observed payoffs. None of the 83 pooled hourly or four-hour months were profitable. The daily model made money in 21 of 83 months.

[Methods and leakage checks](METHODS.md) · [Notebook](InsightAxis-Phase2.ipynb) · [Executed Colab](https://colab.research.google.com/drive/1y-gpGR6fJrc9sfdKEOPIiVmeduqIvsOP) · [Experiment log](report/experiments.csv)

The 194 monthly partitions contain 8,403,240 minutes and produced 810,931 overlapping examples. The model used up, down and no-trade labels. Both barriers hit first in the same minute meant a loss for either side. A timeout paid the actual signed change. At the one-hour horizon there were 131 ambiguous first touches and 19,559 timeouts. Missing funding excluded eight hourly and two four-hour opportunities from the cost comparison. No daily opportunity lacked funding.

The first run had less December funding coverage because the public endpoint was unavailable. The [initial report](initial-coverage/experiments.csv) and the final run have separate ledgers with the same trial numbers. The final run recovered additional historical funding. The repeated random seeds do not count as additional independent placebos.

## Trading results

One basis point is 0.01%. Fees are the approved 0.10% round-trip assumption. Slippage is assumed at 0.01% per side. Signed funding is charged or credited while held. Accuracy includes no-trade labels. Coverage measures the share traded. Gross wins and break-even use priced trades and the observed payoff distribution. The last column estimates the independent trades required to detect +1 bp at 80% power with family correction. Raw trade counts overstate independence.

| Horizon/market | Priced-trades | Accuracy% | Coverage% | Win% | Break-even% | Net-bp/trade | 95%-range | Required |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | 60,368 | 42.29 | 99.83 | 50.37 | 73.02 | -11.66 | -11.91 to -11.41 | 13,549 |
| 1h ETH | 60,444 | 44.39 | 100.00 | 50.50 | 67.78 | -11.53 | -11.87 to -11.18 | 22,311 |
| 1h XAU† | 1,534 | 42.56 | 19.33 | 50.07 | 91.32 | -12.29 | -13.19 to -11.41 | 4,968 |
| 1h XAG† | 6,634 | 37.36 | 100.00 | 48.99 | 73.65 | -11.89 | -12.62 to -11.17 | 12,889 |
| 1h pooled | 128,980 | 43.00 | 95.20 | 50.36 | 70.32 | -11.62 | -11.84 to -11.39 | 17,519 |
| 4h BTC | 15,117 | 44.39 | 100.00 | 50.46 | 61.84 | -11.37 | -12.26 to -10.46 | 48,860 |
| 4h ETH | 15,110 | 44.06 | 100.00 | 49.08 | 59.01 | -13.20 | -14.31 to -12.04 | 83,565 |
| 4h XAU† | 1,979 | 37.08 | 99.90 | 52.30 | 80.23 | -11.08 | -12.10 to -10.09 | 8,379 |
| 4h XAG† | 1,657 | 41.25 | 100.00 | 50.45 | 62.39 | -10.60 | -13.51 to -7.91 | 42,571 |
| 4h pooled | 33,863 | 43.66 | 99.99 | 49.95 | 60.92 | -12.13 | -12.82 to -11.38 | 61,682 |
| 1d BTC | 2,517 | 43.07 | 100.00 | 49.54 | 55.53 | -15.38 | -20.59 to -10.31 | 289,641 |
| 1d ETH | 2,515 | 45.09 | 100.00 | 48.99 | 53.07 | -14.30 | -21.30 to -6.92 | 528,253 |
| 1d XAU† | 291 | 37.67 | 97.00 | 51.89 | 62.80 | -12.28 | -19.25 to -5.65 | 54,392 |
| 1d XAG† | 238 | 42.04 | 97.14 | 50.00 | 54.47 | -10.19 | -26.50 to 5.26 | 225,410 |
| 1d pooled | 5,561 | 43.64 | 99.71 | 49.43 | 54.43 | -14.51 | -19.22 to -9.87 | 382,388 |

† Gold and silver have **insufficient history**. BTC and ETH launched on September 9 and November 29, 2019. Both minute histories start December 31, 2019. Gold launched January 5, 2026 and silver January 7. Gold's January 1 archive prefix failed the activity screen before launch. [Contract dates and primary sources](../phase1/README.md) give the archive details. The final included day is December 30, 2026 UTC. All results are exploratory.

## Basis points per priced opportunity

Abstentions earn zero. Previous uses the last completed hour. Momentum uses four completed hours. Aligned logistic uses return signs and non-overlapping examples. Cash always abstains.

| Horizon/market | Phase2 | Majority | Up | Previous | Momentum | Aligned-logit | Down | Cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | -11.64 | -11.81 | -12.26 | -12.70 | -12.08 | -11.47 | -11.78 | 0.00 |
| 1h ETH | -11.53 | -11.77 | -12.40 | -12.52 | -11.90 | -11.57 | -11.66 | 0.00 |
| 1h XAU† | -2.38 | -1.02 | -12.36 | -12.08 | -12.08 | -2.21 | -11.66 | 0.00 |
| 1h XAG† | -11.89 | -12.31 | -12.42 | -11.79 | -12.58 | -11.85 | -11.69 | 0.00 |
| 1h pooled | -11.06 | -11.18 | -12.33 | -12.54 | -12.02 | -10.99 | -11.72 | 0.00 |
| 4h BTC | -11.37 | -12.30 | -12.57 | -12.55 | -12.22 | -12.36 | -11.47 | 0.00 |
| 4h ETH | -13.20 | -12.89 | -12.55 | -13.15 | -11.38 | -12.03 | -11.54 | 0.00 |
| 4h XAU† | -11.06 | -11.94 | -12.94 | -11.71 | -12.00 | -11.54 | -11.08 | 0.00 |
| 4h XAG† | -10.60 | -12.48 | -14.33 | -12.75 | -13.24 | -11.96 | -9.67 | 0.00 |
| 4h pooled | -12.13 | -12.55 | -12.67 | -12.78 | -11.88 | -12.15 | -11.39 | 0.00 |
| 1d BTC | -15.38 | -10.21 | -14.67 | -13.83 | -16.32 | -15.80 | -9.33 | 0.00 |
| 1d ETH | -14.30 | -14.36 | -11.45 | -16.27 | -18.16 | -8.36 | -12.55 | 0.00 |
| 1d XAU† | -11.92 | -13.80 | -16.23 | -15.05 | -11.30 | -15.06 | -7.77 | 0.00 |
| 1d XAG† | -9.89 | -14.28 | -20.93 | -24.52 | -21.66 | -8.21 | -3.07 | 0.00 |
| 1d pooled | -14.47 | -12.46 | -13.58 | -15.47 | -17.12 | -12.07 | -10.42 | 0.00 |

## Three-class accuracy in percent

| Horizon/market | Phase2 | Majority | Up | Previous | Momentum | Aligned-logit | Down | Cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1h BTC | 42.29 | 41.93 | 41.52 | 40.83 | 41.95 | 42.67 | 42.07 | 16.42 |
| 1h ETH | 44.39 | 44.22 | 43.49 | 43.35 | 44.17 | 44.46 | 44.29 | 12.22 |
| 1h XAU† | 42.56 | 44.27 | 26.87 | 27.62 | 27.74 | 42.64 | 28.37 | 44.76 |
| 1h XAG† | 37.36 | 36.71 | 36.50 | 36.92 | 36.31 | 36.56 | 36.86 | 26.63 |
| 1h pooled | 43.00 | 42.83 | 41.29 | 40.99 | 41.83 | 43.17 | 42.00 | 16.71 |
| 4h BTC | 44.39 | 43.32 | 43.57 | 43.55 | 44.01 | 43.47 | 43.85 | 12.58 |
| 4h ETH | 44.06 | 44.41 | 44.67 | 44.44 | 45.20 | 44.51 | 44.52 | 10.81 |
| 4h XAU† | 37.08 | 35.52 | 33.70 | 35.87 | 35.32 | 35.67 | 37.03 | 29.26 |
| 4h XAG† | 41.25 | 39.57 | 36.91 | 38.84 | 39.02 | 39.51 | 41.62 | 21.47 |
| 4h pooled | 43.66 | 43.16 | 43.16 | 43.27 | 43.79 | 43.28 | 43.64 | 13.20 |
| 1d BTC | 43.07 | 44.42 | 43.46 | 43.31 | 43.38 | 42.79 | 44.74 | 11.80 |
| 1d ETH | 45.09 | 44.73 | 45.65 | 43.90 | 44.10 | 45.57 | 44.25 | 10.10 |
| 1d XAU† | 37.67 | 37.67 | 37.00 | 38.00 | 39.67 | 35.33 | 42.00 | 21.00 |
| 1d XAG† | 42.04 | 37.14 | 37.96 | 36.33 | 36.73 | 38.78 | 44.49 | 17.55 |
| 1d pooled | 43.64 | 43.88 | 43.86 | 42.98 | 43.21 | 43.46 | 44.36 | 11.78 |

[All scores](report/scores.csv) · [Monthly results](report/months.csv) · [Fold audit](report/folds.csv) · [Observed and shuffled results](report/placebo.csv)

The paired intervals resample seven-day blocks together across markets. Each horizon used 100 full shuffled comparisons. The minimum corrected p-value exceeds 5% at that resolution. No significance claim is possible. The losses and uncertainty independently rule out a pass.
