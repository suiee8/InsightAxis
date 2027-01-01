# Stage B | Confirmed structure and trade limits

**The engineering checks passed on free Colab CPU.** All eight market and bar-size series matched the independent batch calculation, including provisional extrema, ATR, confirmation time and price. Each series also matched five shortened histories, for 40 prefix checks. The local verifier matched the returned source and data hashes and checked event order and counts across 40,880 bar records and 2,757 confirmed points. No strategy has been scored or validated by these checks.

[Specification](PLAN.md) | [Coverage](coverage.csv) | [Confirmed points](confirmed.csv) | [Per-bar state](states.csv) | [Colab notebook](InsightAxis-StageB.ipynb)

| Market | Bar | Scheduled bars | Incomplete | ATR ready | Confirmed points |
|---|---|---:|---:|---:|---:|
| BTC | 4h | 15,336 | 12 | 15,181 | 1,083 |
| BTC | 1d | 2,556 | 10 | 2,403 | 158 |
| ETH | 4h | 15,336 | 21 | 15,117 | 1,080 |
| ETH | 1d | 2,556 | 15 | 2,361 | 149 |
| Gold | 4h | 2,184 | 74 | 2,002 | 164 |
| Gold | 1d | 364 | 23 | 281 | 18 |
| Silver | 4h | 2,184 | 286 | 1,312 | 102 |
| Silver | 1d | 364 | 89 | 48 | 3 |

The decision pool requires BTC and ETH. Neither metal has two years of history. Their summaries are descriptive. The minute archive covers January 2020 through December 30, 2026 for BTC and ETH and starts in January 2026 for the metals. Any missing, inactive or invalid minute invalidates its bar. That choice restarts the 14-bar warmup and provisional leg at gaps. It particularly limits silver daily coverage. No rule was adjusted in response.

## Using the output

Times are UTC minutes since the Unix epoch. Use only points whose confirmed time has arrived and never link a setup across segments. The extreme_end field identifies the end of the bar containing the extreme. Its price could not be labeled a confirmed pivot at that earlier time. Side 1 denotes a high and -1 a low. The live leg remains provisional. On a confirmation bar the provisional columns are empty. A new leg starts on the following bar. Wilder ATR uses the mean of the first fourteen true ranges. Track the high first and keep the first equal extreme. Confirm only on a closing reversal of at least twice current positive ATR.

Only 4-hour bars with a 24-hour maximum hold and daily bars with a 120-hour maximum hold are accepted. The clock starts at entry, exactly 60 minutes after close. Book reserves one slot per setup and market from acceptance until exit or expiry, including the pending hour. Process actual exits chronologically before new requests at the same timestamp. A shared book prevents opposite directions or different bar sizes bypassing the lock. Independent trials have separate books. Timing and overlap were tested as engineering contracts. Actual entry prices, exits, fees, funding, setups and controls belong to Stage C.

## Reproduction

Run all cells in the embedded notebook on free Colab CPU without a Drive mount. The notebook verifies its compressed historical input and downloads InsightAxis-StageB-results.zip. To rebuild in this research folder with the parent dependencies, run pack.py then build.py using the original Phase 2 archive in Downloads and the Phase 5 hash manifest. Local preparation verified 192 historical minute partitions and aggregated OHLC only. Run verify.py after the Colab download to check the returned data and extract the tables. The packaged states are research artifacts only. No production or forward-test files were used.

The 843-slot registry is unchanged. Stage C requires approval and advance registration of all 12 trials before performance testing. The five conditions, 20,000 shuffles plus identity and cumulative Holm correction remain in force.
