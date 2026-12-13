# Perpetual Analyze audit, 13 December 2026

The four contracts each have five paper intervals. The [pinned development report](MODEL-REPORT.md) supplies historical hit rates for long and short one-ATR stops with TP1 at 2R, plus 1R on 5m and 15m. This gives 56 previews across 20 charts.

| Interval | Previews | Net intervals | Best lower bound after costs, R |
| --- | ---: | ---: | ---: |
| 5m | 16 | 16 | -1.545 |
| 15m | 16 | 16 | -0.795 |
| 1h | 8 | 8 | -0.518 |
| 4h | 8 | 4 | -0.501 |
| 1d | 8 | 0 | Unavailable |

All 56 historical hit rates fall below 55%. None is a calibrated estimate for the current market. The net interval requires 30 comparable observations across at least 30 distinct days after excluding ambiguous exits and incomplete funding. A total of 36 previews have incomplete validation blocks, including some that still have descriptive intervals. A missing interval conveys no estimate of profitability.

The [coverage inventory](MODEL-COVERAGE.md) explains the missing open interest and funding. No classifier qualified across all three blocks. Seven Kalman comparisons passed numerical checks but lack a qualifying paired policy replay. The report supplies no approved decision model. The snapshot endpoint independently rejects positive decisions under this family.

## Reproduction

With the local app running, execute `node scripts/e2e/analyze-matrix.mjs --perps`. The test saves standard Analyze snapshots and switches between previews without logging a paper position. It compares the displayed prices, volatility floor and overlay levels with the API, checks every candidate's geometry, and counts overlapping rejection reasons. Live cost and volatility checks change with new candles.

The five-minute cache retains three completed UTC days and their preceding close for the EWMA reference. Extra history is excluded from the chart engine input. Changing the stop distance would change the outcome distribution and requires its own registered comparison under the [model design](MODEL-DESIGN.md).
