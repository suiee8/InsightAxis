# Phase 5G | Five information sources

**No candidate qualified.** All 15 pooled tests lost money at the 12 bp benchmark plus signed funding. Even removing all fees and slippage on those same trades, no pooled rule reached 70% profitable months. This is a bound on the same calls, not an estimate of personal execution costs.

[Audit](AUDIT.md) | [Coverage](coverage.csv) | [Protocol](PROTOCOL.md) | [Timing amendment](AMENDMENT.md) | [Scores](scores.csv) | [Controls](comparisons.csv) | [Months](monthly.csv) | [Cost bounds](cost_bounds.csv) | [Registry](registry.csv)

## Pooled results

Net values are basis points per priced trade. One basis point is 0.01%. The final column adds back 12 bp and retains funding. The markets and periods differ by source, so these figures do not rank sources on a common sample.

| Input | Hold | Priced | Net bp | 95% interval | Profitable months | At zero fee and slippage |
|---|---|---:|---:|---:|---:|---:|
| Spot vs futures | 1h | 8,955 | -12.59 | -13.15 to -12.05 | 2/81 | 29/81 |
| Spot vs futures | 4h | 2,210 | -11.45 | -13.46 to -9.37 | 16/81 | 43/81 |
| Spot vs futures | 24h | 359 | -4.21 | -19.01 to +10.85 | 32/81 | 41/81 |
| Book imbalance | 1h | 23,088 | -11.84 | -12.22 to -11.47 | 0/48 | 20/48 |
| Book imbalance | 4h | 5,852 | -11.29 | -12.61 to -10.07 | 2/48 | 24/48 |
| Book imbalance | 24h | 987 | -14.35 | -22.35 to -6.44 | 15/48 | 25/48 |
| Liquidations | 1h | 3,157 | -12.00 | -13.06 to -10.95 | 3/81 | 43/81 |
| Liquidations | 4h | 666 | -17.14 | -22.16 to -12.17 | 17/81 | 29/81 |
| Liquidations (delayed) | 24h | 142 | -27.09 | -56.83 to +2.60 | 30/81 | 33/81 |
| Displayed liquidity | 1h | 40,863 | -12.00 | -12.27 to -11.72 | 0/48 | 21/48 |
| Displayed liquidity | 4h | 9,942 | -11.75 | -12.85 to -10.68 | 1/48 | 25/48 |
| Displayed liquidity | 24h | 978 | -16.22 | -25.13 to -7.35 | 12/48 | 18/48 |
| Cross-exchange | 1h | 1,462 | -13.35 | -16.10 to -10.69 | 5/81 | 17/81 |
| Cross-exchange | 4h | 327 | -12.47 | -21.68 to -3.43 | 12/81 | 20/81 |
| Cross-exchange | 24h | 47 | -57.06 | -109.94 to -2.88 | 7/81 | 7/81 |

Daily spot flow earned 7.79 bp after funding before trading costs. After costs it lost 4.21 bp on average, and 32 of 81 months were profitable. It needed 57. The 95% interval includes both losses and gains.

The only positive individual mean was delayed daily silver liquidation reversal at +82.09 bp across six trades in six weeks. The power calculation required 35 independent observations. Some bootstrap draws contained no trades, leaving the interval undefined. Only five of eight months were profitable. Daily gold cross-exchange had 227 usable hours and zero calls. The four calls missing funding across the pooled tests stayed unpriced.

## How the decision was made

The 69 evaluations comprise 54 individual and 15 pooled rows. All five gates recorded zero passes. The registry carries forward 343 slots, adds the 75 original slots and five delayed daily liquidation slots. Six unmatched metal spot slots and five original daily liquidation slots remain unavailable at p = 1. The first-day liquidation sample never overlaps the original daily input hour. The delayed test uses the same hour one day earlier and cannot resolve the original timing. No approval is possible from that sparse sample.

1. Both the mean and its lower 95% bound must be positive. The paired bootstrap uses 3,000 circular seven-day samples synchronized across markets.
2. Lower bounds must beat the strongest control on both matched calls and all opportunities. The best control is selected again in each draw among 12 alternatives including cash and frozen Phase 5E.
3. At least 70% of eligible months must be positive, counting silence, with a positive total after removing the best month.
4. Each fixed rule faces 9,999 synchronized weekly block permutations within each month. Holm correction covers all 423 slots at 5%. There was no fitted selection step. The smallest new raw p was 0.0066 and all new adjusted values were 1.
5. Occupied weeks proxy independent observations for 80% power. The scores give the requirement at a positive observed mean and at +1 bp. A missing requirement at a nonpositive effect is a failure.

All decisions precede entry by 60 minutes. The original barriers, adverse ties, timeouts and signed funding are unchanged. Flow, venue and liquidation grids start in April 2020 for BTC and ETH. Book grids start in January 2023. Metals have under two years of data. This is reused research history ending December 30, 2026 UTC. No sealed data, live model or Phase 6 changes.

## Individual markets

Each cell shows net bp per priced trade followed by the number of priced trades.

| Input | Hold | BTC | ETH | Gold | Silver |
|---|---|---:|---:|---:|---:|
| Spot vs futures | 1h | -12.75 (4,771) | -12.41 (4,184) | Unavailable | Unavailable |
| Spot vs futures | 4h | -11.05 (1,177) | -11.91 (1,033) | Unavailable | Unavailable |
| Spot vs futures | 24h | -4.61 (192) | -3.74 (167) | Unavailable | Unavailable |
| Book imbalance | 1h | -12.00 (11,946) | -11.56 (8,278) | -11.90 (2,196) | -12.15 (668) |
| Book imbalance | 4h | -11.53 (3,016) | -10.74 (2,048) | -10.94 (581) | -14.35 (207) |
| Book imbalance | 24h | -2.99 (478) | -23.33 (335) | -19.26 (109) | -43.32 (65) |
| Liquidations | 1h | -12.49 (1,420) | -12.09 (1,423) | -10.63 (177) | -7.80 (137) |
| Liquidations | 4h | -11.87 (296) | -23.00 (298) | -12.40 (40) | -17.18 (32) |
| Liquidations (delayed) | 24h | -39.79 (65) | -24.94 (65) | -21.94 (6) | +82.09 (6) |
| Displayed liquidity | 1h | -12.16 (17,325) | -11.82 (17,713) | -12.15 (3,255) | -11.97 (2,570) |
| Displayed liquidity | 4h | -11.77 (4,281) | -11.47 (4,263) | -11.92 (768) | -13.21 (630) |
| Displayed liquidity | 24h | -9.30 (467) | -21.29 (406) | -12.93 (60) | -46.63 (45) |
| Cross-exchange | 1h | -14.50 (993) | -10.59 (426) | -10.78 (6) | -14.67 (37) |
| Cross-exchange | 4h | -13.97 (214) | -10.08 (101) | -23.15 (1) | -4.22 (11) |
| Cross-exchange | 24h | -44.50 (29) | -83.10 (16) | No calls | -30.80 (2) |

## Next decision

Keep Phase 6 closed. Before registering more trading rules, measure how quickly the four continuously sampled signals lose predictive information. Compare the same timestamps with returns during the notice period and after entry. Preserve the one-hour notice for any eligible rule. Keep liquidation timing unresolved until continuous data are available. Treat this as a proposed diagnostic only.

## Reproduction

Use the research workspace, Python 3.13, the parent requirements and the additional requests dependency here. Restore the original Phase 5E and 5F local panels using their reproduction instructions if absent. Run the notebook or the commands below from phase5g. Keep the sibling phase5 replay code and phase5f registry in place. The ZIP contains scripts and aggregate results only. Use a clean local directory for a fresh download. Vendor revisions or rate limits may affect future downloads. Preserve the supplied receipts for comparison.

~~~text
python check_control.py
python fetch.py
python external.py
python inputs.py
python score.py
python verify.py
python publish_local.py
~~~

The shipped objects.csv fixes the archive list. inventory.py and probe.py are optional source discovery tools. Existing verified local files allow offline scoring. The delay exception is documented in the amendment.
