# Expanded four-market experiment

This is a new offline study. The limits below were chosen before scoring the new strategies. The earlier research has already examined parts of this history. This is a retrospective screen, with no rights to change the registered studies, promote a paper policy or enable trading. Preserve every comparison, including failures.

## Data split

* Use complete Binance BTCUSDT and ETHUSDT spot candles starting in August 2017. Drop off-grid minutes. Require agreement with separately published 15m archives before aggregation. Reset features after missing crypto bars. Use no spot shorts.
* For gold and silver use independently checksummed monthly spot quote mirrors. Older OANDA-labelled prices can provide pretraining data. They have no reliable spread or funding series, so never score them as executable positions. Use Dukascopy bid and ask for historical intraday transfer tests and compare their overlapping prices with the other source. Use the earlier quotes only once. Avoid treating two price feeds as independent samples of the same return.
* Stop historical reads at 1 March 2025 UTC exclusive, including all model features. Start a new series on 1 November 2026. Use Binance for the entire recent test including actual metal perpetual funding times, rates and marks. Start the matched comparison on 25 November and stop at the end of 16 December. No open position or indicator crosses the excluded period. The existing backtest windows are descriptive.
* Fit each market and timeframe separately. Use 2020–22 for a development comparison, then 2023, 2024 and the first two months of 2025 for subsequent checks. Refit only from matured observations available before the next test window, with a separate calibration window. Train the most recent historical model before the exclusion and freeze it for the Binance transfer test. Compare metal pretraining with a Dukascopy-only fit.

## Comparisons

Reconstruct loss sources for the existing plans. Compare the original trade structure and a cost check at the decision and again at entry. In a separate family test volatility-scaled breakouts, trend continuation, pullbacks, mean reversion and statistical forecasts of realized net outcomes. Include cash as the zero-return alternative. Report passive spot returns separately. Use 1h and 4h candles for the main comparisons and add 15m for the intraday metals study. The earlier confidence baseline covers 5m as well.

Use completed bars, at least a minute of delay, entry only after the decision and one open position per test. Use the next observed bid or ask for historical quotes. Keep metal proxy tests within the same day and flatten before the late UTC session break. Do not extrapolate proxy returns to perpetuals. Check exits against finer bars, handle gaps adversely and give the stop priority when the order is unknown. Include any actual funding in the Binance perpetual tests. For comparable risk, target 0.25% equity at the stop with at most one times notional. Model 10 bp fees and 2 bp slippage on each side and double both for stress. Reuse identical trades and sizes for the primary cost stress.

## Decision rule

Require positive net returns across every full calendar year from 2020 through 2024, at least 100 completed trades, positive aggregate return under doubled costs, and positive net results in both shorter checks. A year with no trades cannot pass. Report drawdowns and trade counts. Also require adequate matching exchange evidence, including at least 30 recent trades per market, positive stress performance and a demonstrable improvement over the original engine. Profit from a spot proxy cannot satisfy the exchange requirement. Inspect concentration, paired uncertainty and sensitivity to removing the best outcomes for any surviving candidate. Never choose a threshold by maximizing the final test. Failing candidates stay out of the recommendation path. Independent forward evidence and the existing promotion checks would still be required after any retrospective pass.

## Follow-up diagnostics

After the main comparisons, repeat each ridge and gradient boosting fit using only the 730 days preceding its cutoff, including the same 180-day calibration interval. Keep features, execution conditions, training embargoes, probability thresholds and test decisions fixed. Compare Brier error on paired usable labels, then compare non-overlapping fills under both cost assumptions. Preserve all markets and periods. These additional tests, the shifted entry times, alternative calendars and cross-venue checks are descriptive and cannot make a failed candidate eligible.
