# Pre-implementation audit · fb6cd33

The inventory covers the web and API applications, four TS engine packages, deployment, evidence and research scripts, and archived stages A–C and phases 0–6. Findings below refer to the inspected decision paths. A static scan cannot certify every notebook or historical source.

| Path | Finding and consequence |
| --- | --- |
| apps/api/src/insightaxis_api/{history,store,evidence_archive}.py | Storage keys are **open** milliseconds. History can also return a forming bar. Joining on ts directly would leak higher closes. EvidenceArchive caps interactive windows at 400 bars on 4h and 1d. Local phase23 BTC/ETH 4h globs each have 11,574 rows, 11,562 distinct opens and a 610-day gap. Blind concatenation would corrupt windows. |
| packages/indicators/src/{ma,volatility,volume}.ts, packages/agent/src/{analyze,replay,tools}.ts | Streaming indicators and closed-bucket replay already exist. prepare limits HTF by end time. Live book, derivatives and delayed quotes have no historical vintage guarantee. Exclude them. Correlated trend votes and unfiltered wick extremes can reinforce noise. |
| packages/patterns/src/{swings,chartpatterns}.ts, packages/ew-engine/src/{pivots,rules,engine,unmodelled}.ts | Fractals have a right-hand delay and the ATR reversal engine stamps confirmation. Backdating to the extremum or recomputing merged swings over the entire tape would leak. Neckline breaks lack mandatory participation confirmation. Hard impulse rules, ratios and diagonal warnings already exist. Scores are heuristic and lack a wave-3/5 momentum check. |
| API ledger/{adaptive_model,quant_scoring}.py, scripts/research/{expanded_models,ma1_barriers}.py, research/phase6/fixed/fixed.py | Existing logistic, ridge and boosting paths use settled labels, training statistics and chronological calibration. No raw-price MSE, random split, full-sample scaler or centered rolling leak established in these paths. Small calibration tails, setup-specific labels and fixed horizons limit transfer. Historical model selection and reused evidence remain sources of optimism. |
| API backtest/{strategies,engine,walkforward,routes}.py | Causal signals and next-open fills already exist. Grid search uses train only but trades the first combination even if none qualify. Costs are fixed, positions discrete and last trades liquidate on close. It has no label-interval purging for learned forecasts. |

## File plan in execution order

Preserve the historical benchmark, frozen Phase 6 evidence, paper gate and public API. The new engine replaces forecasting and execution in an opt-in research run. No live orders or promotion.

1. In research/quant/validation.py implement shared-clock purging, embargo, rolling/expanding windows and uniqueness. Add requirements.txt for isolated dependencies and __init__.py for the package.
2. In data.py validate close-stamped input, read partitioned Parquet via DuckDB, build time/volume/dollar bars and backward joins. In features.py implement Kalman, fixed-width fractional differences, ATR geometry and rolling regimes.
3. In structure.py implement confirmed multiscale reversals, PIP significance, participation-gated patterns and ranked Elliott projections. Integrate these into features.py including macro bias and zones.
4. In model.py build lazy window datasets, patched transformer, quantiles, auxiliary output and optional foundation adapter. In execution.py implement shared event labels, costs, fills and sizing. In meta.py fit weighted trees, calibrate probabilities and select the threshold on held-out history.
5. In experiment.py and __main__.py orchestrate fold-local training and the existing EMA(9,21) signal with identical cost and barrier rules. In metrics.py report account and forecast statistics. Add test_quant.py for prefix invariance, alignment, structure, training and fill regressions. Record results in results.json and research/quant/README.md, linked from root README.md.

Use 2020–2024 BTCUSDT and ETHUSDT perpetual archive data, 4h execution with daily and weekly context, calendar-synchronized walk-forward folds. This is reused development history before the 2025-03-10 holdout boundary. No claim of independent replication, tradability or profit.

## Follow-up scope after the first run

Include the original API EMA simulator in addition to the barrier-matched comparison because forced exits materially change turnover. Correct the unselected-fold fallback in apps/api/src/insightaxis_api/backtest/walkforward.py and add a regression in apps/api/tests/test_backtest.py. Preserve the HTTP response shape and reject entirely invalid grids. This fix is separate from the frozen EMA parameters used in the comparison.

Update the matching fallback text in apps/web/src/components/backtest/BacktestPanel.tsx. Run purged three-fold diagnostics inside each meta-training block and record them separately from the forward returns.
