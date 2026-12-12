# Phase 24 capabilities

**Unvalidated: paper trading only**

| Surface | Available | Boundary |
| --- | --- | --- |
| Trading | BTC, ETH, XAU and XAG USD-M perpetuals on 5m, 15m, 1h, 4h and 1d | Spot presets and the 1m analyst remain separate. |
| Context | Confirmed swing clusters and touches, supply and demand, channel, dominant swing Fibonacci levels, volume nodes, ADX regime, ATR and available agent patterns and Elliott Wave | Volume is assigned at each bar's typical price. Short histories may lack confirmed swings or full agent context. |
| Sentiment | Funding, open interest, account long/short ratio and taker imbalance when present | No synthetic replacements. Metals off-hours concern the reference session. Calendar coverage ends 12 December 2026 UTC. |
| Ladder | Long and short one-ATR market previews, 2R first target on each interval and 1R alternatives on 5m and 15m. The top preview is drawn automatically. Compare estimated size, EWMA range, breakeven, historical TP1 and net R with intervals. | Base rates describe history. An unsupported interval ranks after supported alternatives. Missing evidence never becomes a positive forecast. |
| Manual paper | Select a preview and click **Paper-trade this preview**. View recent outcomes, mean net R, target hit intervals, loss attribution and calibration under **My discretionary results**. | The next open after the click sets the fill and recenters the displayed distances. Results use one unit of risk. Review after the complete 48-bar horizon and funding checks. No orders, engine evidence or forward counts. |
| Journal | Log an engine abstention separately with **Log no trade to paper journal**. | Logging an abstention leaves the discretionary ledger untouched. |
| Evidence | Status and failure reason per model, UTC input period, sample count, fingerprints, fees and slippage | Missing or invalid local report means unavailable. No performance claim. |

The [model report](MODEL-REPORT.md) lists the actual comparisons. The [acceptance record](PHASE24-ACCEPTANCE.md) separates fixture results from market evidence.
