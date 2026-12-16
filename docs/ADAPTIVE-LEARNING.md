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

The dashboard totals describe simulations and can include overlapping observations. Training and promotion exclude overlapping 48-bar windows within each market, ambiguous paths, unfilled reference plans and incomplete funding. A full outcome is available only after the horizon, so even a 1d signal needs at least 48 days. Missing candles trigger retries. Overdue paths block fitting and promotion.

Training requires 30 independent training opportunities, 60 calibration opportunities and 30 validation opportunities, with warm-up and embargo gaps. A weekly fit needs 30 fresh independent outcomes. At 500 training examples a gradient-boosted tree alternative competes with regularized logistic and ridge regression. IA_LEARNING_LOSS_THRESHOLD defaults to 0.20 and IA_LEARNING_REJECT_THRESHOLD defaults to 0.30. These upper bounds can be tightened for future fits. Each artifact freezes its thresholds and parameters. A running prospective test keeps its model fixed while later weekly candidates queue.

Promotion requires at least 100 prospective trades per policy, 30 challenger fills per market, gains in three markets, a negative upper bound on the 95% paired weekly block interval for challenger minus current loss rate, positive net and stressed results, no worse drawdown, calibration checks and a deflated Sharpe probability of at least 0.95. A model that skips all opportunities cannot qualify. The previous policy continues in parallel. Rollback checks the most recent shared window with at least 100 trades for each policy for a significant increase in losses.

These are simulated tests. Passing them does not establish that future recommendations will be profitable.
