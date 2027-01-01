# Phase 4 | Historical pattern search

**0 of 64 comparisons passed.** Seven rules covered funding reversals, price and open interest, BTC leadership, squeeze breakouts, earlier ETH up calls, engulfing candles and confirmed Elliott impulses.

7 had positive averages. The lower 95% limit was positive for 2. Only 0 beat the strongest baseline on matched events with a positive lower bound. 0 reached the 70% profitable-month requirement.

1 cleared the Holm-adjusted shuffle test. This asks whether the margin over the best baseline was unusually high relative to shuffled outcomes. The margin itself can still be negative.

**Earlier ETH up calls.** Among 31,192 priced hourly calls from 2020 through 2025, 52.38% closed up versus 50.72% of eligible hours. With first-touch exits and costs, the mean was -12.29 bp per trade (95% range -12.74 to -11.81). The gap to the best control was -7.41 bp per opportunity. The adjusted shuffle p-value was 0.040. Profitable months numbered 0 of 71. This is a separate logistic proxy because original earlier rolling calls were unavailable.

**Positive lower limits**

- BTCUSDT 24h rule W averaged 121.33 bp on 7 events in 7 weeks. The range was 104.48 to 139.64 bp. Only 7 of 83 months made money. The adjusted shuffle p-value was 0.591.
- XAUUSDT 24h rule O averaged 48.63 bp on 6 events in 5 weeks. The range was 9.70 to 73.31 bp. Only 2 of 10 months made money. The adjusted shuffle p-value was 1.000.

## How to read the results

These results are exploratory. Gold and silver have insufficient history. BTC and ETH minute archives start December 31, 2019. Gold and silver launched January 5 and 7, 2026. All inputs end before December 31, 2026 UTC.

F fades extreme funding. O buys when price and open interest rise. B follows BTC on ETH. S follows a squeeze breakout. U buys earlier ETH up calls. C follows an engulfing candle. W follows a confirmed fourth wave into a possible fifth. W covers a single minor-degree rule. It cannot establish performance of the full Elliott engine.

Fees assume 0.10% round trip and slippage of 0.01% each way, plus signed funding. One basis point is 0.01%. Hit rate counts first touches in the chosen direction. Close direction is separate. Closed-minute availability is assumed. Dated open interest releases were sparse.

Trade windows do not overlap within a test. Occupied seven-day blocks approximate independent clusters. Dependence may persist. Missing confidence limits indicate fewer than 95% usable bootstrap draws. The independent sample estimates assume stable variance, which is especially uncertain for small samples. See required_1bp in scores.csv for the planning target.

The Drive folder includes comparisons.csv for baselines and time-matched random entries, slices.csv for years and volatility, months.csv for stability, scores.csv for all gates, experiments.csv for the trial ledger and PLAN.txt for the preregistration. No later phase was run.

## All comparisons

|Rule|Market|Hours|Events|Weeks|Hit %|Net bp|95% range|Holm p|Pass|
|---|---|---:|---:|---:|---:|---:|---|---:|---|
|F|BTC|1|4993|79|47.97|-10.30|-11.52 to -9.03|1.0000|False|
|O|BTC|1|1806|39|37.65|-12.44|-13.43 to -11.45|1.0000|False|
|S|BTC|1|2735|362|39.56|-12.47|-13.65 to -11.28|1.0000|False|
|C|BTC|1|11227|362|40.38|-13.17|-13.73 to -12.63|1.0000|False|
|W|BTC|1|276|192|44.93|-11.39|-15.48 to -7.48|1.0000|False|
|F|BTC|4|1247|79|46.35|-10.44|-14.84 to -6.24|1.0000|False|
|O|BTC|4|453|39|40.18|-12.94|-17.22 to -9.01|1.0000|False|
|S|BTC|4|695|314|43.88|-11.91|-16.43 to -7.81|1.0000|False|
|C|BTC|4|2770|361|42.74|-12.93|-14.93 to -10.95|1.0000|False|
|W|BTC|4|62|57|54.84|-5.99|-19.70 to 7.82|1.0000|False|
|F|BTC|24|218|64|47.25|-7.33|-32.53 to 16.39|1.0000|False|
|O|BTC|24|75|37|56.00|3.83|-25.14 to 28.87|1.0000|False|
|S|BTC|24|79|73|41.77|-39.98|-72.55 to -9.04|1.0000|False|
|C|BTC|24|493|283|40.16|-21.05|-33.52 to -9.60|1.0000|False|
|W|BTC|24|7|7|100.00|121.33|104.48 to 139.64|0.5906|False|
|F|ETH|1|6036|85|47.50|-10.47|-11.97 to -8.92|1.0000|False|
|O|ETH|1|1875|38|40.85|-12.41|-13.66 to -11.15|1.0000|False|
|S|ETH|1|2624|361|41.23|-13.12|-14.76 to -11.50|1.0000|False|
|C|ETH|1|11085|362|42.44|-13.10|-13.79 to -12.38|1.0000|False|
|W|ETH|1|304|216|40.13|-15.87|-21.29 to -10.65|1.0000|False|
|B|ETH|1|4113|362|48.43|-11.37|-12.63 to -10.15|1.0000|False|
|U|ETH|1|31192|310|43.95|-12.29|-12.74 to -11.81|0.0400|False|
|F|ETH|4|1508|85|46.95|-8.77|-13.55 to -4.20|1.0000|False|
|O|ETH|4|465|38|41.94|-13.46|-17.10 to -9.73|1.0000|False|
|S|ETH|4|690|308|45.07|-11.76|-17.14 to -6.53|1.0000|False|
|C|ETH|4|2710|362|44.54|-12.59|-15.50 to -9.69|1.0000|False|
|W|ETH|4|83|77|42.17|-9.05|-24.69 to 7.75|1.0000|False|
|B|ETH|4|1138|356|48.95|-12.61|-17.11 to -8.13|1.0000|False|
|F|ETH|24|270|69|48.52|-0.21|-27.33 to 30.42|1.0000|False|
|O|ETH|24|78|36|48.72|-12.63|-41.68 to 18.33|1.0000|False|
|S|ETH|24|84|80|35.71|-52.93|-95.08 to -11.09|1.0000|False|
|C|ETH|24|463|272|44.92|-11.67|-29.76 to 6.51|1.0000|False|
|W|ETH|24|11|11|27.27|-85.63|-201.31 to 33.59|1.0000|False|
|B|ETH|24|174|151|45.98|-17.50|-44.48 to 10.57|1.0000|False|
|F|XAG|1|459|20|31.81|-11.26|-14.18 to -8.27|1.0000|False|
|O|XAG|1|136|5|44.85|-8.68|-13.41 to -4.26|1.0000|False|
|S|XAG|1|339|47|38.94|-10.00|-13.40 to -6.11|1.0000|False|
|C|XAG|1|1174|49|39.18|-12.37|-14.13 to -10.77|1.0000|False|
|W|XAG|1|36|27|36.11|-22.27|-35.40 to -10.24|1.0000|False|
|F|XAG|4|112|20|32.14|-16.90|-31.01 to -0.60|1.0000|False|
|O|XAG|4|33|5|48.48|-2.05|-18.91 to 18.77|1.0000|False|
|S|XAG|4|80|41|42.50|-15.13|-27.73 to -3.32|1.0000|False|
|C|XAG|4|286|48|37.06|-18.06|-24.72 to -11.91|1.0000|False|
|W|XAG|4|13|11|38.46|-29.39|-74.03 to 10.61|1.0000|False|
|F|XAG|24|10|9|60.00|49.30|-31.22 to 130.87|1.0000|False|
|O|XAG|24|6|5|83.33|81.50|-12.87 to 135.26|1.0000|False|
|S|XAG|24|16|13|18.75|-68.02|-113.77 to -19.86|1.0000|False|
|C|XAG|24|58|33|44.83|-10.16|-42.10 to 23.04|1.0000|False|
|W|XAG|24|1|1|100.00|116.44|unavailable|1.0000|False|
|F|XAU|1|420|17|24.76|-12.50|-14.17 to -10.85|1.0000|False|
|O|XAU|1|142|5|14.79|-13.86|-16.64 to -11.61|1.0000|False|
|S|XAU|1|490|48|26.12|-12.31|-13.62 to -10.96|1.0000|False|
|C|XAU|1|1457|49|28.35|-12.35|-13.11 to -11.58|1.0000|False|
|W|XAU|1|41|30|31.71|-12.21|-17.76 to -6.69|1.0000|False|
|F|XAU|4|102|17|23.53|-16.48|-27.65 to -8.48|1.0000|False|
|O|XAU|4|35|5|20.00|-12.12|-19.70 to -5.47|1.0000|False|
|S|XAU|4|109|44|27.52|-15.22|-19.27 to -11.70|1.0000|False|
|C|XAU|4|359|49|35.10|-10.50|-12.88 to -8.02|1.0000|False|
|W|XAU|4|7|6|42.86|-17.05|-37.60 to 8.21|1.0000|False|
|F|XAU|24|13|11|46.15|1.36|-35.46 to 37.74|1.0000|False|
|O|XAU|24|6|5|66.67|48.63|9.70 to 73.31|1.0000|False|
|S|XAU|24|22|18|31.82|-25.96|-50.42 to 3.10|1.0000|False|
|C|XAU|24|75|38|41.33|-10.77|-26.50 to 4.93|1.0000|False|
|W|XAU|24|4|3|25.00|-26.13|-68.36 to 69.74|1.0000|False|

## Preregistered methods

InsightAxis Phase 4 | Historical exploration only | UTC through Dec 30, 2026
Every rule is fixed before evaluation. No threshold fitting or selection across patterns.
F REVERSAL. Crowded carry may unwind. Fade the latest nonzero funding settlement of at least 3 bp magnitude, delayed over 60 min, expires after another 12h.
O CONTINUATION. New long exposure may sustain buying. Go long if both daily open interest and price rose over the same completed UTC day. Use the latest observable day only after the Phase 3 release stamp, expire at 72h.
B LEAD. BTC information may diffuse to ETH. Follow BTC's last hourly move on ETH if its magnitude exceeds twice the preceding 30 hourly returns' SD.
S SQUEEZE. Pent-up orders may sustain a range break. If the prior six hourly returns' SD is under 60% of the preceding 30h SD (both exclude breakout), follow the close outside the preceding six highs/lows.
U EARLIER ETH. A repeatable directional signal should increase up frequency over its unconditional rate in 2020-25. Long only on expanding binary hourly logistic p>=0.5 using five return signs. Measure raw hour up precision and base rate as well as first-touch economics. Historical original rolling calls unavailable here. This is a research proxy, never evidence about the original model.
C CANDLE. An engulfing real body may indicate a change of control. Follow the second opposite body if it contains and exceeds the first.
W WAVE. After four valid impulse legs, a fifth may extend the trend. Follow wave 1 only at confirmation of wave 4, minor 2.5 Wilder ATR(14) pivots, extension first, waves 2 and 4 non-overlapping with origin and wave 1 respectively, wave 3 beyond 1. One prespecified Elliott verdict, not the full multi-degree engine.
C and W must beat a fair random side on the very same event (exact time and volatility). Use its exact expectation and 2000 random paths.
All four markets x 1h/4h/24h for F,O,S,C,W. B ETH only. U earlier ETH 1h only. 64 primary trials. No subgroup mining. Holm across 64 including unavailable tests.
Closed hourly bars at T-60. Phase 2 eligibility and payoff. 10 bp assumed taker round trip + 2 bp slippage + signed funding. Missing funding excluded for all. Ties lose and timeouts pay actual return.
Monthly expanding aligned logistic and majority with full horizon gap. Aligned labels have uniqueness one. Weekly outcome-block shuffles within month, common permutations across markets, refit all learned rules. 1599 replications with plus-one correction. Smallest possible first-step Holm p is 64/1600. Seed 417031.
Paired circular seven-day bootstrap, identical calendar draws across markets, 3000 draws. Require positive lower 95% net bp/trade and paired lead over best control both per event and per opportunity including abstentions. At least 70% of all scored months positive and positive excluding best, Holm placebo p<=.05, sufficient power. Power planning at +1 bp and observed positive effect, 80% power and two-sided family alpha .05. Non-overlapping trades may remain dependent. Report separate occupied weekly blocks as conservative independent-event proxy. No claim of independence. No promotion on sparse history.
Low, medium and high volatility use last 30 completed hourly returns SD relative to trailing 168h SD (<0.75, 0.75 to 1.25, >1.25). Missing is separate. Years and bins descriptive only.