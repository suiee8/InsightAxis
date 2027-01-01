# Phase 2 protocol

## What the model knows

Each forecast is issued one hour before the target opens. The signed returns for the preceding 1, 2, 4, 8 and 12 hours are the only model inputs. The 720 minutes ending at the forecast must be complete and active under the Phase 1 screen. The forecast does not depend on target activity, realized funding, trade duration or exit type. As before, the archive cannot establish real-time publication latency.

Monthly sessions use the Binance USD-M public one-minute archives from the first available crypto day, December 31, 2019, through December 30, 2026. Daily candle files supply both partial months. The first gold and silver months are January 2026. All archive dates end before December 31, 2026 UTC, and no private model or evaluation inputs are loaded. The reader verifies SHA-256 receipts and timestamp alignment before keeping the fields needed for the research. No original archive or individual training example is placed in the local project.

## The three targets

H is 60, 240 or 1,440 minutes. Each target uses the sample standard deviation of **30 non-overlapping H-minute simple returns ending at the forecast time**. A target without the required lookback cannot produce a call. Position size is one unit of notional. The assumed taker fee is 10 basis points round trip, with another 1 basis point on each side for slippage. The barrier distance in return units is

```
max(1.5 × 0.0012, 0.5 × historical standard deviation)
```

The forecast uses a percentage distance. The eventual entry price fixes the two price levels at execution. Future funding never enters this distance. Realized signed funding enters the payoff for all observed settlements from entry through the last minute held. Positive rates charge longs and credit shorts. Settlement at entry is included. This is a timing assumption, and the model assumes fills exactly at a touched level before slippage.

The minute high and low determine the first touch. A single first touch assigns up or down. Both levels touched first in the same minute give no unambiguous direction, so the three-class label is no-trade, recorded separately as a tie. **Either trade loses the barrier distance plus execution costs**, adjusted for funding. If neither level is reached by H, the label is no-trade. An issued trade still earns its signed actual close-to-open return at the deadline, less costs. An abstention earns zero. All entries, exits, ties and timeouts remain in the evaluation population. A missing funding history excludes the opportunity from the full-cost comparison for every strategy. It remains in the class counts and gross comparison.

## Monthly validation

- Training starts every 30 minutes and includes only samples whose full deadline is inside the month. Weights average the reciprocal number of concurrent label windows over each nominal horizon. This conservative definition does not increase the weight based on which barrier happened to win.
- Evaluation starts at UTC multiples of H. Labels on that grid cannot overlap within a market. At a monthly refresh only labels with deadlines by the month boundary enter training and window selection. The first forecast from the new fit must follow by at least H. The previous fit covers earlier targets when available. The first usable month initializes the models.
- One-vs-rest logistic regressions estimate the three classes from the same signed returns as in Phase 1. Each uses the summed binary log loss with L2 coefficients 1 for the intercept and 10 for the slopes. Grouping identical sign patterns preserves that objective. The normalized probabilities sum to one. The largest wins, with exact ties resolved in the fixed order no-trade, down, up.
- The research model selects expanding or trailing-six-month training by earlier out-of-sample multiclass Brier loss. Equal loss selects expanding. Controls are the historical majority, always up, previous completed hour, four-hour momentum, expanding logistic trained on the aligned evaluation grid, always down and always abstain. These are historical research comparisons only.
- Accuracy measures exact three-class agreement. Coverage is the fraction of eligible targets receiving a trade. The economic comparison uses basis points per priced opportunity, including zeros for abstentions. Mean net return per trade divides by the number of trades with observed funding. Comparing the two metrics prevents a low-coverage rule from receiving credit for skipping losses without reporting its participation.
- Break-even is the gross win rate that would give zero mean net return at the observed payoffs. For mean net gains A on positive gross trades and mean net returns B on other trades, it is −B / (A − B) when A > B. It is undefined without both groups. This quantity differs from exact three-class accuracy.

## Uncertainty and decision rules

Each horizon receives 3,000 paired moving-block bootstrap draws of seven consecutive UTC days, keeping the same dates across all contracts and approaches. Intervals use the 2.5th and 97.5th percentiles. For each draw the best control is selected again using net return per opportunity. That comparison includes cash, which earns zero.

For each horizon, 100 weekly-block shuffles within months preserve the order inside each block and shuffle the settlement outcomes together. The same week ordering is used for every available market. Each repetition repeats fitting, prior-loss window selection and baseline comparisons. The statistic is the research return per opportunity minus the best control. The plus-one p-value is Bonferroni-adjusted across three horizons times five reported populations. With 100 shuffles the smallest possible adjusted p-value is 15/101. This design can detect a failure but cannot establish significance at 5% under this correction. The significance requirement is unchanged.

A pass would require positive average net return per trade with a positive lower 95% bound, a paired advantage, at least 70% profitable months, profitability after dropping the best month, a corrected placebo win, and adequate independent power. For planning, independent trades required for a hypothetical +1 bp effect use the observed net standard deviation, 80% power and a two-sided family error rate of 5% across the 15 comparisons. Overlapping markets and serial dependence prevent treating the raw count as proof of independent power. All history is exploratory.

## Reproducing the run

[Open the source notebook in Colab](https://colab.research.google.com/drive/1y-gpGR6fJrc9sfdKEOPIiVmeduqIvsOP) or upload [the source-only notebook](InsightAxis-Phase2.ipynb). Use a hosted free CPU and connect Drive in the Files sidebar. The cloud archive under `My Drive/InsightAxis-Research/Phase2-<UTC run time>` includes the monthly minute and target Parquet files, receipts, aggregate results and a hash manifest. The storage cell must print `VERIFIED DRIVE` for persistence to be established. The separate summary ZIP contains aggregate reports only.

The run used an isolated directory on the active Colab CPU because a second free session was unavailable. Its source-only notebook hash was `943998ebd0f372e757cbfa53fd5f18d2f0595da9ba0a67f76ea7ff5018def662`. The notebook builder draws only on Phase 1 source code. The report verifier uses only the aggregate CSV files.
