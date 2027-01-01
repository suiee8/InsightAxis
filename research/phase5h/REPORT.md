# Phase 5H | Does the signal fade, or depend on the market?

**No trading rule passed.** All 54 original comparisons reproduced Phase 5G. The 54 older-input comparisons and 216 regime comparisons also failed all five gates. Thirteen of the 324 evaluations generated no priced trades. A further 54 timing diagnostics tested whether price movement faded before entry. None survived Holm correction.

[Protocol](PROTOCOL.md) | [Timing](decay.csv) | [Trading scores](scores.csv) | [Month feasibility](activity.csv) | [Monthly results](monthly.csv) | [Controls](comparisons.csv) | [Registry](registry.csv)

## Timing study

These are pooled direction-adjusted gross log movements in basis points per hour. Notice covers the hour immediately before entry. First covers the first hour after entry. Hold averages over the whole horizon. The gap is notice minus first. All three use the same calls within a row. The notice window was never traded. These open-to-close moves exclude fees, barriers and funding and differ from the trading results.

| Source | Hold | Paired | Notice | First | Hold mean | Gap | 95% gap interval |
|---|---:|---:|---:|---:|---:|---:|---:|
| Spot vs futures | 1h | 8,955 | -1.14 | -0.04 | -0.04 | -1.11 | -2.79 to +0.53 |
| Spot vs futures | 4h | 2,210 | -0.61 | -0.39 | -0.13 | -0.23 | -3.45 to +2.98 |
| Spot vs futures | 24h | 359 | +5.26 | +1.24 | +0.09 | +4.02 | -4.70 to +13.17 |
| Cross-exchange | 1h | 1,462 | -0.65 | +0.81 | +0.81 | -1.47 | -11.53 to +10.65 |
| Cross-exchange | 4h | 327 | -4.87 | +1.22 | +0.16 | -6.09 | -29.34 to +19.07 |
| Cross-exchange | 24h | 47 | -0.67 | +14.81 | +1.35 | -15.48 | -59.38 to +28.49 |
| Book imbalance | 1h | 23,091 | +0.13 | -0.59 | -0.59 | +0.72 | -0.21 to +1.58 |
| Book imbalance | 4h | 5,853 | +0.59 | -0.96 | -0.65 | +1.55 | -0.60 to +3.67 |
| Book imbalance | 24h | 987 | +0.89 | -0.35 | -0.15 | +1.24 | -3.51 to +5.77 |
| Displayed depth | 1h | 40,863 | -0.14 | +0.08 | +0.08 | -0.22 | -1.02 to +0.56 |
| Displayed depth | 4h | 9,942 | +0.44 | +1.00 | +0.04 | -0.56 | -2.15 to +0.98 |
| Displayed depth | 24h | 978 | -0.07 | +0.83 | -0.13 | -0.90 | -5.30 to +3.33 |

Every pooled gap interval includes zero. The data do not establish that the notice requirement consumed an edge. The separate trading test aged the source by one additional hour with the original entry and call times. This changes which calls fire. Its returns are not a paired estimate of decay. Only daily cross-exchange was positive when aged, at +9.93 bp over 69 trades with a 95% interval of -52.11 to +69.23.

## Regime study

Each filter acts on the original signal alone. The following table gives net bp per priced trade at 12 bp round trip plus signed funding. Volatility is relative to the market's recent history. The trend measure uses the prior day's net movement relative to total absolute movement. Both are computed using hours ending at least one hour before the call.

| Source | Hold | Original | Aged | Low range | Low trend | High range | High trend |
|---|---:|---:|---:|---:|---:|---:|---:|
| Spot vs futures | 1h | -12.59 | -11.96 | -13.34 | -12.30 | -11.30 | -12.57 |
| Spot vs futures | 4h | -11.45 | -12.94 | -13.05 | -11.55 | -8.53 | -9.61 |
| Spot vs futures | 24h | -4.21 | -14.90 | -21.27 | +35.78 | +9.34 | +14.38 |
| Cross-exchange | 1h | -13.35 | -12.85 | -12.84 | -15.03 | -14.86 | -10.97 |
| Cross-exchange | 4h | -12.47 | -8.53 | -9.84 | -12.72 | -0.98 | -31.48 |
| Cross-exchange | 24h | -57.06 | +9.93 | -10.22 | -15.53 | -85.48 | -92.00 |
| Book imbalance | 1h | -11.84 | -12.02 | -11.99 | -12.04 | -11.72 | -11.58 |
| Book imbalance | 4h | -11.29 | -11.03 | -11.35 | -9.09 | -12.35 | -10.76 |
| Book imbalance | 24h | -14.35 | -7.12 | -15.96 | -27.43 | -14.64 | -2.98 |
| Displayed depth | 1h | -12.00 | -12.15 | -12.14 | -12.53 | -11.77 | -11.54 |
| Displayed depth | 4h | -11.75 | -11.91 | -11.62 | -10.16 | -11.78 | -13.44 |
| Displayed depth | 24h | -16.22 | -10.34 | -16.17 | -12.76 | -17.15 | -18.18 |

## Why the positive pooled results failed

| Daily rule | Trades | Net bp | 95% interval | Active months | Profitable months | Occupied weeks | Required observations |
|---|---:|---:|---:|---:|---:|---:|---:|
| Spot vs futures low trend | 38 | +35.78 | -13.75 to +85.88 | 29/81 | 16/81 | 37 | 376 |
| Spot vs futures high range | 85 | +9.34 | -21.00 to +39.01 | 45/81 | 26/81 | 68 | 5,476 |
| Spot vs futures high trend | 38 | +14.38 | -26.35 to +52.47 | 23/81 | 12/81 | 34 | 1,771 |
| Cross-exchange aged | 69 | +9.93 | -52.11 to +69.23 | 22/81 | 14/81 | 50 | 11,933 |

All four needed 57 positive months. The best pooled average, daily flow in low-volatility trends, had just 29 active months. BTC contributed 21 trades averaging +22.23 bp and ETH contributed 17 averaging +52.52 bp. Both intervals cross zero. The highest individual average, +105.98 bp for daily silver cross-exchange in low-volatility ranges, came from one trade. Ranking these results after inspection does not validate them.

## Validation and limits

- All five gates recorded zero passes. Mean net and its lower 95% bound must be positive. Lower margins must beat the best of 12 controls including frozen 5E and cash on matched calls and all opportunities. At least 70% of months must be positive including silence, with positive total after dropping the best month. Holm significance must reach 5%. Occupied weeks proxy independent observations for 80% power. Scores include +1 bp requirements.
- We used 3,000 paired circular seven-day resamples and 19,999 synchronized within-month weekly permutations per test. Each timing test compares the observed signed difference against permuted hourly differences. No threshold search. The 843-entry registry includes 423 prior slots and 420 new ones. The 42 missing metal spot slots remain at p = 1. All new adjusted p-values were 1. Pooled rows reuse the underlying market observations.
- BTC and ETH have matched spot data. Other rules also include the shorter gold and silver histories. Depth measures displayed liquidity only. Historical archive availability cannot establish exact release times. [Phase 5G audit](../phase5g/AUDIT.md) documents source gaps. Liquidations were outside this study. No new live or sealed data were used. Research ends on December 30, 2026 UTC.
- Verification checks input hashes, future perturbations at sample cutoffs, disjoint states, hourly timing, frozen replays, cost arithmetic, pooling, monthly totals, Holm correction and all five decisions. Undefined sparse intervals cannot pass.

## Proposed Phase 5I

Screen for monthly feasibility before another outcome study. Compare one fixed, continuously active daily BTC/ETH rule that uses regime as a forecast input with the same rule without regime. Define features, training windows and cost hurdle before scoring. Keep the 60-minute notice, all controls and five gates. Reused history remains exploratory. Phase 6 stays closed.

## Reproduction

Run in research/phase5h with the parent Python dependencies and the verified Phase 5G local hourly archives, features and Phase 5F panels. The bundle contains aggregate outputs and scripts. Sibling project code and local inputs are required. Preserve registration.csv and the protocol. The notebook runs the same commands.

~~~text
python prepare.py
python evaluate.py
python verify.py
python package_results.py
~~~
