# InsightAxis weekly comparison · January 1, 2027

**The adaptive model kept the same prediction inputs and decision logic.** Training and calibration now reuse calculations. The largest additions are historical research, market data handling and a replay that distinguishes confirmed swings from provisional ones. No improvement in future profitability has been established.

The seven-day cutoff is December 25, 2026 at 12:06 IST. [3c9ded6](https://github.com/suiee8/InsightAxis/commit/3c9ded6) on December 23 was the last commit available by then. The comparison covers 25 intervening commits through [ed690a0](https://github.com/suiee8/InsightAxis/commit/ed690a0) plus this delivery. It compares source revisions. The research archive also includes work completed outside Git before this week.

## Side by side

| Segment | At the cutoff | January 1 | Measured change or practical effect |
|---|---|---|---|
| Adaptive model | 12 top-level functions | 13 functions | 10 original functions unchanged. Only train and boost changed, with one new split_masks helper. 14 lines added and 10 removed. |
| Tree training | Rebuilt candidate splits for each of three targets | Builds one shared set per training fit | 3 builds to 1, or 66.7% fewer split-building passes. Still 24 boosting rounds per target, same quantiles and learning rate. |
| Calibration | Repeated decision inference at each distinct loss threshold | Scores once at the widest threshold and applies stricter cutoffs to the result | Up to 3 decision passes to 1 per candidate. The existing equivalence test passed. This does not measure elapsed speed. |
| Historical replay | Loaded and decoded rows before dropping overlapping windows | Streams settled rows and reserves windows before decoding independent payloads | Less redundant decoding. Tests cover ties, late settlements and unusable windows. No memory benchmark was run. |
| Prediction and risk | Existing features, folds, eligibility, scoring and action selection | Same functions and unchanged agent, wave, pattern and indicator packages | No measured increase in live accuracy, win rate or net return. |
| Hourly data | No hourly dataset or experiment scripts in this revision | Strict hourly inputs and checks for malformed data | The [historical audit](phase0/README.md) also corrected an activity filter that consulted two future hours. |
| Market display | No four-chart grid | Live BTC, ETH, gold and silver grid with freshness indicators | All four markets can be viewed together. Feed freshness is separate from prediction quality. |
| Research evidence | No tracked research directory at that commit | [Evidence by phase](README.md), [855 ledger slots](stageC/registry.csv), 20,000 shuffles for each final trial | Earlier 228 was the Phase 5C subtotal. The final 12 trials followed 843 slots, including reservations. |
| Swing timing | No dedicated historical setup replay | 8 market and bar-size series, 40,880 scheduled bars, 2,757 confirmations | [Streaming and batch checks](stageB/REPORT.md) passed. A pivot appears only when confirmed. Stops and outcomes wait for entry and exit. |
| Trading workspace | Analyst verdict and overlay | [Six historical scenarios](stageC/REPORT.md) in two settings, each marked Not validated | 6,986 triggers and 6,130 accepted events across four markets. Only BTC and ETH determined eligibility. |

## What the performance numbers mean

- The Phase 0 historical hourly audit moved from 51.95% on 5,238 calls to 52.17% on 5,254 after correcting training and scoring. That is +0.22 percentage points on a changed sample. The corrected model still trailed always non-up by three calls. This is a data-quality comparison, not a week-over-week live gain.
- [Phase 5C](phase5c/REPORT.md) had zero qualifiers from 78 comparisons. [Stage C](stageC/scores.csv) had zero from 12 different comparisons. Eight final means were negative, two positive and two had no calls. The different setups, populations and exits rule out interpreting their averages as a model improvement.
- Four-hour Wave 3 returned +9.77 bp per priced call after costs and funding on 318 pooled events. Its 95% interval was −13.67 to +33.61 bp. Only 48 of 81 months were positive against 57 required. The adjusted p-value was 1.00 and 216 occupied weeks fell short of 11,138 estimated independent calls.
- The notice remains 60 minutes. The five gates remain unchanged. The frozen forward sample was not used. No new model was promoted.

## Verification

The 23 adaptive API tests and 270 web tests passed. Frontend lint, type checking and the production build passed. A clean extraction reproduced all nine public replay assets. The weekly comparison used no new trading trial.

For a reproducible source comparison, run these commands from the repository at this report revision. Function counts compare top-level Python function syntax trees, ignoring formatting. The two ledger modules together changed by 53 additions and 27 deletions. CSV rows and embedded notebooks should not be counted as model code.

~~~sh
git diff --numstat 3c9ded6 HEAD -- apps/api/src/insightaxis_api/ledger
git diff 3c9ded6 HEAD -- apps/api/src/insightaxis_api/ledger/adaptive_model.py
git diff --stat 3c9ded6 HEAD -- packages
git log --oneline 3c9ded6..HEAD
~~~
