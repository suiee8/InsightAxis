# Adaptive recommendations

The Learning page shows the original engine alongside a local model that can filter a recommendation or adjust its levels. It cannot create a trade from a no-trade decision, reverse direction, change position sizing or place orders. Spot shorts are diagnostic only.

## Operation

Run the web and API workers with IA_LEARNING_SHADOW_ENABLED enabled (the default) outside demo mode. The API initializes additive tables in quant-paper.sqlite on startup. The first run imports on-time quantitative paper plans with input hashes and volatility data. It reconstructs their paths from closed candles. Older verdicts without compatible capture records remain in the existing ledger. They do not count as prospective evidence.

The Learning page offers three controls.

- Pause adaptation uses the original engine and suspends model fitting and promotion. Recording and settlement continue. Resume restores the selected models.
- Roll back all models switches each timeframe to its previous version and clears pending challengers.
- Restore original and pause selects the original engine and suspends autonomous changes. These operations preserve the audit history.

Use GET /api/v1/learning/quant/adaptive?offset=0 for the authenticated dashboard, including the ten latest completed reviews. Increment offset by ten for older results. POST to the same path with /pause, /resume, /rollback or /restore for controls. Scoring happens inside authenticated POST /api/v1/verdicts with adaptiveCapture. The returned adaptivePatch contains the saved decision. A save failure blocks an actionable adaptive result.

## Evidence and timing

Each engine fingerprint and interval has a separate policy across BTC and ETH spot and gold and silver perpetuals. The primary intervals are 15m, 1h, 4h and 1d. Decisions are frozen before the next candle opens. A background worker evaluates all alternatives over the same 48 closed candles. A pullback requires a fill. The mirrored direction has the same planned risk and target distances and never enters selection. The simulation charges modeled fees, slippage and applicable funding. A skip returns zero. R measures returns in units of initial risk.

The dashboard starts with forward paper trades. Use the source selector to examine imported history or dashboard simulations separately. Each summary includes a market breakdown, fees, slippage, funding and the number of first-target exits that lost money. The cost view highlights executions where charges alone reached 1R. Here 1R is the distance between the actual simulated fill and the stop. It can be very small if the market moved after the plan was created. The monthly view and the review history retain all sources.

Dashboard totals describe simulations and can include overlapping observations. The forward paper view also shows a non-overlapping sample. Within each market the earliest settled plan reserves the full 48-bar window across timeframes before checking whether its outcome is usable. This prevents an overlapping winner from replacing an excluded trade. The comparison uses the same windows for original and adaptive decisions, counts skips as zero and doubles fees and slippage while leaving funding unchanged. If a stress result is missing, the dashboard withholds the corresponding total. This diagnostic can span different versions of the model.

Training and promotion use separate samples for each engine and timeframe. They exclude overlapping 48-bar windows within each market, ambiguous paths, unfilled reference plans and incomplete funding. A full outcome is available only after the horizon, so even a 1d signal needs at least 48 days. Missing candles trigger retries. Overdue paths block fitting and promotion.

Training requires 30 independent training opportunities, 60 calibration opportunities and 30 validation opportunities, with warm-up and embargo gaps. A weekly fit needs 30 fresh independent outcomes. At 500 training examples a gradient-boosted tree alternative competes with regularized logistic and ridge regression. IA_LEARNING_LOSS_THRESHOLD defaults to 0.20 and IA_LEARNING_REJECT_THRESHOLD defaults to 0.30. These upper bounds can be tightened for future fits. Each artifact freezes its thresholds and parameters. A running prospective test keeps its model fixed while later weekly candidates queue.

Promotion requires at least 100 prospective trades per policy and 30 challenger fills per market. The challenger must beat the active model and cash in every market at both normal and doubled execution costs. For each market the worker sorts the same independent opportunities by start time and divides them into two halves, giving an odd extra opportunity to the later half. Each half must earn a positive return under both cost assumptions. A skipped opportunity contributes zero. The proof stores the active and challenger returns in R and the challenger’s two half-period totals.

The remaining requirements include a negative upper bound on the 95% paired weekly block interval for challenger minus current loss rate, no worse drawdown, calibration checks and a deflated Sharpe probability of at least 0.95. The previous policy continues in parallel. Rollback checks the most recent shared window with at least 100 trades for each policy for a significant increase in losses.

## Learning from losses

Each new capture can use up to 60 non-overlapping original outcomes from the same engine, interval, market, direction, trend and setup. They must have settled by the close of the decision candle. The review records how many losses came from costs or funding, how often a stopped trade later reached its target within the horizon and how often a plan expired at a loss. Winners remain in the denominator. The weekly regression challenger uses these rates only after 30 comparable outcomes. Older snapshots retain their original information.

The challenger also checks stop distance, target room and projected costs. Calibration and validation must each beat the original plan and zero over the same opportunities, both after normal costs and after doubling fees and slippage. A failed calibration cannot advance on validation alone. Prospective promotion also requires beating the active policy and zero under both cost assumptions. Skips contribute zero.

The [offline confidence study](CONFIDENCE-STUDY.md) tested the cost screen and a separate high-confidence model. The [expanded study](EXPANDED-RESULTS.md) tests additional training history, alternative entry rules and forecast models. Both use simulated trades. Neither activated a model. Passing these tests cannot establish future profitability.
