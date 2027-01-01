# InsightAxis | Final historical screen and product handoff

**No setup passed. All six setups in both settings are Not validated.** The study ends here. Stage D had no candidates. No forward period was opened, read or scheduled. The research stops before Phase 6. The live model is unchanged.

[Pre-registered rules](PLAN.md) · [Reservation](registered.csv) · [Final ledger](registry.csv) · [Full scores](scores.csv) · [Raw and accepted calls](events.csv) · [By year and volatility](periods.csv) · [Months](monthly.csv) · [Baselines](baselines.csv) · [CPU run](runtime.json)

## BTC and ETH pooled, April 2020 through December 2026

The two positive means both fail all five conditions. Eight other averages are negative and two rules never fired. Each accepted call was priced. The intervals are paired calendar-block bootstrap percentiles of net bp per trade. A month with no trades counts against the 70% requirement. Calls needed estimates the number of independent observations for 80% power at the measured positive effect. A dash marks an undefined estimate. The scores file also includes the requirement for an assumed +1 bp effect where variance is measurable.

| ID | Setup | Bar | Events | Wins | Net bp | 95% interval | Positive months / 81 | Occupied weeks | Calls needed |
|---|---|---|---:|---:|---:|---|---:|---:|---:|
|844|Wave 3 start|4h|318|55.66%|+9.77|−13.67 to +33.61|48|216|11,138|
|845|Wave 3 start|Day|49|44.90%|−25.31|−170.83 to +122.08|17|42|—|
|846|Wave 5 exhaustion|4h|86|40.70%|−49.85|−106.62 to +5.49|20|68|—|
|847|Wave 5 exhaustion|Day|13|46.15%|+7.18|Unavailable|6|12|246,154|
|848|Sweep and reclaim|4h|2,319|49.25%|−10.67|−20.97 to −0.24|32|353|—|
|849|Sweep and reclaim|Day|391|46.04%|−38.06|−94.05 to +19.47|39|211|—|
|850|Breakout and retest|4h|1,179|49.70%|−18.39|−33.03 to −3.22|32|330|—|
|851|Breakout and retest|Day|213|46.95%|−50.40|−123.07 to +17.29|29|138|—|
|852|Trend pullback|4h|861|48.55%|−15.13|−30.51 to +0.62|32|330|—|
|853|Trend pullback|Day|114|42.11%|−83.66|−184.90 to +20.56|26|88|—|
|854|Unwind|4h|0|—|—|—|0|0|—|
|855|Unwind|Day|0|—|—|—|0|0|—|

The daily exhaustion interval is unavailable because at least one of 3,000 bootstrap draws contained no priced calls. The frozen method rejects that bound. Sparse historical open interest limits what can be inferred from zero unwind calls. See [dated archive coverage](../stageA/monthly.csv) and [availability assumptions](../stageA/REPORT.md). The original release of a replaced file cannot be recovered from its current timestamp. Missing inputs stayed missing.

## Decision

Every row failed each individual gate. For example, four-hour Wave 3 had a negative lower bound. Its paired lower differences were −39.27 bp per call versus the best paired baseline, −0.157 bp per opportunity versus the best full policy and −4.15 bp versus matched random entries. Removing its best month left +2,060 bp summed over trades, but only 48 months were positive against a minimum of 57. Its raw shuffle p was 0.0748. All twelve adjusted p-values were 1. Occupied weeks are an independence proxy, with only 216 against 11,138 required. Even weekly independent observations for two years would fall well short. These historical estimates cannot validate a forecast.

The earlier 228 was a Phase 5C subtotal. The [Phase 5H ledger](../phase5h/registry.csv) had 843 slots including reservations. Stage A found no threshold mismatch requiring a rerun. The twelve new trials were reserved as 844–855 before scoring. There were no additional variants. The Holm family retained all earlier entries. Each new trial used 20,000 permutations plus the identity. The earlier results and their original shuffle counts remain archived.

## Timing and replay

The [Stage B audit](../stageB/REPORT.md) covers four markets and two settings, 40,880 scheduled bars and 2,757 confirmed extrema. In Stage C, all eight series passed four additional prefix comparisons each. Signal detection consumes completed bar and lagged input fields only. Gaps reset structure. The price of a pivot belongs to the extreme bar, but it becomes available only at confirmation. The six rules, mirrored directions, volatility bands and control comparisons are in the fixed plan. Unwind uses its registered long direction. Market-year-direction-volatility matching averages all other eligible entries. Controls use the same path and costs.

The 4h and daily books are separate experiments with respective maximum holds of 24 and 120 hours after entry. A pending or open call blocks another in the same setup and market. Entry is the minute open 60 minutes after bar close. The first one-ATR barrier touched wins or loses according to direction. Ties lose. Timeouts exit at the last close. Signed funding is charged from entry through the last held minute, in addition to 12 bp round trip. Trade sums are descriptive and do not represent portfolio returns. Gold and silver are descriptive only with under two years each. Across all markets, 6,986 raw triggers yielded 6,130 accepted and priced events. Rejected rows contain diagnostic path fields only. Use accepted and priced flags for reporting. Times are UTC epoch minutes, exit_min is exclusive. The reference column is a close-based illustration, while the actual invalidation uses entry minus side times ATR.

In the local app open Trading → Setup history. Select BTC, ETH, gold or silver and a replay bar size. The separate panel uses historical Binance USDT perpetual prices even when a spot chart is selected. A solid line connects confirmed extremes. The dashed leg can change. Hover a pivot for its confirmation time. Use the slider, previous/next setup, or a row timestamp. Each row shows its most recent accepted trigger. Stops are hidden until entry and win rate and net results include only closed calls at the cursor. A no-setup state means no new accepted event. Outside the scoring window the study makes no call. The last included minute was 2026-12-30 23:59 UTC. The last bar closes at midnight. No live setup inference or verdict is attached. The evidence page links the scores.

## Reproduce and verify

1. Use Python 3.13 and [research dependencies](../requirements.txt). Keep the stage directories together. From research/stageC run ../.venv/Scripts/python.exe verify.py. This checks the notebook payload, ledger, Holm, gates, trade arithmetic, locks, and every raw trigger against the streaming detector. It rebuilds the eight historical JSON files and score download under apps/web/public/replay without a new evaluation.
2. The [original notebook](InsightAxis-StageC.ipynb) records the exact Colab CPU program and compressed snapshot. Do not execute the spent reservation again. To reproduce inputs from source, pack.py reads the named historical Phase 2 and 3 archives in Downloads, Stage B bars and states, Stage A releases and Phase 5F lead-60 controls. The packaged input avoids provider revisions. build.py embeds the source and inputs. The run used [free Colab CPU](https://colab.research.google.com/drive/1W7buBUcsMfgeUjPVVMgkVworrHCpxDtb).
3. A future authorized reproduction must first append new reservations to registry.csv, use the new IDs only for scoring, update the family size for power and Holm and regenerate a separate notebook. register.py documents the original one-time reservation. Preserve the original notebook, outputs and prior p-values. No new test is proposed.
4. From apps/web run npm test, npm run lint and npm run build. If Git discovery times out, supply IA_CODE_COMMIT from git rev-parse HEAD in that shell. The replay tests use the eight recorded datasets. The frontend runs with the existing project startup instructions.
