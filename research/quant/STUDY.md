# Why the first upgrade lagged EMA

**Keep the revised models offline.** The strongest measured problems were frequent barrier exits, weak directional forecasts and very small realized positions. The revised two-asset rule improved on the first engine for BTC while losing money on ETH. Pooling ten auxiliary spot markets made both selected results worse. The revised models reduced drawdown versus full-size EMA, but the twelve-asset rule also trailed a simple constant-weight control on both instruments.

[Comparison CSV](summary.csv) · [All fold metrics, fit boundaries and input hashes](study-results.json) · [Original study](README.md)

## Walk-forward results

These numbers compound each instrument's three consecutive, flat-start periods separately. The extension covers January and February 2025. The two earlier periods informed the redesign. The extension was excluded from all model and policy fits for its own evaluation. No borrowing or funding costs are included.

| Policy | BTC net | ETH net | BTC worst fold drawdown | ETH worst fold drawdown |
|---|---:|---:|---:|---:|
| Original API EMA | +132.86% | −21.02% | 39.34% | 48.89% |
| EMA, same costs as revised engine | +117.92% | −28.79% | 40.25% | 50.56% |
| First upgraded engine | −1.56% | +1.74% | 1.89% | 1.36% |
| Revised, two assets | +105.46% | −6.25% | 29.02% | 47.55% |
| Revised, twelve assets | +53.53% | −42.16% | 26.71% | 46.10% |
| Constant weight from twelve-asset validation | +74.90% | −22.73% | 32.41% | 39.72% |
| Revised, twelve assets at double costs | +25.53% | −55.08% | 32.39% | 52.08% |

### What each validation period chose

| Fold | Asset | Matched EMA | First upgrade | Revised pair | Revised pool | Pool Sharpe |
|---|---|---:|---:|---:|---:|---:|
| 1 | BTC | +43.77% | 0.00% | +35.55% | +14.11% | 0.61 |
| 1 | ETH | −33.85% | 0.00% | −12.91% | −37.27% | −1.43 |
| 2 | BTC | +48.68% | −1.56% | +48.68% | +27.99% | 1.01 |
| 2 | ETH | +66.29% | +1.74% | +66.29% | +28.91% | 0.93 |
| Extension | BTC | +1.94% | 0.00% | +1.94% | +5.11% | 1.00 |
| Extension | ETH | −35.26% | 0.00% | −35.26% | −28.48% | −3.90 |

The two-asset selector chose payoff sizing in fold 1 and unmodified EMA thereafter. Its result therefore depends heavily on staying with EMA. The pooled selector chose forecast, payoff and forecast sizing respectively. It outperformed matched EMA on both instruments during the 59-day extension, but all three paired 95% intervals versus EMA included zero. In the extension, the mean log-growth difference across assets was +0.065 with interval [−0.117, +0.230]. Against the validation-sized constant control it was −0.006 with interval [−0.092, +0.063].

The pooled selector also trailed several of its own fixed variants. For example, always applying the combined rule returned +52.45% BTC and +0.63% ETH. Selecting that rule after seeing these results would contaminate the comparison. The short validation tail and correlated markets are plausible contributors to unstable choices. This study cannot establish either as the cause.

### Did more assets improve forecasting?

The panel contained 97,452 four-hour bars. The pair and pool trained on 2,236 versus 5,716 windows, then 3,696 versus 14,476 and finally 5,156 versus 23,236. The final pooled payoff model trained on 3,354 completed EMA legs. These training sets expand and overlap. Counts across refits are not independent examples.

Mean pinball loss across the five quantiles, weighted by scored rows across both instruments and all three folds, is lower for better forecasts.

| Horizon in bars | Historical quantiles | Pair adjusted | Pool raw | Pool adjusted |
|---|---:|---:|---:|---:|
| 1 | 0.27917 | 0.28205 | 0.28601 | 0.28267 |
| 6 | 0.77821 | 0.77387 | 0.78402 | 0.78100 |
| 12 | 1.15186 | 1.15315 | 1.16115 | 1.15468 |

Residual calibration reduced average pooled loss at every horizon. The calibrated pool still trailed the pair and the historical quantile control at all three horizons. The extra data did not establish transfer to these two perpetuals. Joint training changes both sample composition and optimization steps, so the result alone cannot isolate which mattered.

## Diagnosing the original shortfall

Both historical windows reproduce the earlier signals, thresholds, trade counts and returns. In this table, each cell is the net return of a separate starting account unless explicitly marked gross. The two windows start January 2 at 04:00 UTC in 2023 and 2024 and each run for 2,190 four-hour bars.

| Change under test | BTC 1 | ETH 1 | BTC 2 | ETH 2 |
|---|---:|---:|---:|---:|
| Native 9/21 EMA | +47.29% | −31.51% | +54.06% | +75.02% |
| Reversal EMA, gross | +66.40% | −21.52% | +72.83% | +100.20% |
| Reversal EMA, matched costs | +43.77% | −33.85% | +48.68% | +66.29% |
| EMA with barriers, gross | +47.48% | −35.62% | +66.35% | +1.49% |
| EMA with barriers, matched costs | −41.43% | −76.80% | −41.75% | −68.32% |
| Forecast median with barriers, full size | −76.55% | −79.37% | −73.12% | −69.40% |
| Add setup and regime rules, full size | −0.71% | −34.75% | −47.05% | −26.69% |
| Add probability gate, full size | 0.00% | 0.00% | −13.34% | +10.61% |
| Add original sizing | 0.00% | 0.00% | −1.56% | +1.74% |

1. **Short exits changed both turnover and payoff.** In fold 2, BTC went from 82 reversal trades to 573 barrier trades. The gross result remained positive but could not absorb repeated fees, spread and slippage. ETH went from 96 to 596 trades. ETH's gross return had already dropped from +100.20% to +1.49% before costs. A fee-only explanation misses that loss of trend participation. The barrier arm also stops opening positions 12 bars before each fold ends.
2. **The median provided weak direction.** At 12 bars the first two folds' sign accuracy ranged from 46.9% to 50.7%. Raw forecast trading lost money in all four comparisons. Setup filtering improved each outcome while leaving all four negative. Those controls change turnover and exposure as well as trade selection.
3. **The probability gate was poorly calibrated in fold 1.** Mean predicted barrier-hit probabilities were 14.1% and 13.7%, versus observed 38.0% and 41.8%. No threshold qualified on the prior tuning block. All 479 candidates were rejected. Fold 2 produced 489 candidates, 104 probability passes and 54 non-overlapping trades. The gate reduced losses on BTC and turned the ETH full-size result positive. Removing it indiscriminately would have made performance worse.
4. **Sizing compressed gains and losses.** The gated full-size ETH return of +10.61% became +1.74%. BTC's −13.34% became −1.56%. Mean weights at bar closes were just 0.68% for ETH and 0.50% for BTC. Low drawdown alone says little about predictive skill.

## Fixed before running the ablations

Use the same two 2,190-bar BTCUSDT and ETHUSDT perpetual folds, followed by the 354 bars of January and February 2025. The first two periods have already informed the decision to investigate turnover. The short extension is new to this experiment, but the repository has used historical data for other research. Keep the March 2025 holdout and paper study untouched. No live changes.

Use the ten other spot tickers in the local evidence archive as auxiliary training observations. Exclude BTC and ETH spot to avoid duplicate underlying assets. Compare on the original perpetuals only. These are a convenience sample of surviving symbols. Record normalized input hashes and fold cutoffs.

1. In panel.py build the archived and pooled inputs, split on shared close timestamps, fit original and pooled PatchTST models and export intermediate predictions for repeatable, inexpensive policy comparisons. Retain historical v1 as a control. Separate enhanced forecaster training from a trailing validation period. No fit sees a label that reaches the next block. Use a one-bar embargo and seed 17.
2. In study.py and overlay.py isolate zero-cost versus costed barriers, signal direction, structural candidate filtering, meta acceptance and sizing. Include the native EMA and a cost-matched, reversal-only EMA. Measure forecast accuracy against zero/empirical quantiles. Compare the same refit schedule with two versus twelve instruments.
3. Replace repeated re-entry with one position per 9/21 EMA leg. Evaluate bounded risk reductions using volatility, calibrated forecast disagreement and a learned estimate of net trend payoff. Choose a configuration inside each fold on earlier data only. Compare to fixed controls, including no learned overlay. Report absolute exposure, turnover, risk and performance, including a doubled-cost sensitivity. Do not pick the highest-returning outer variant as the optimized result.
4. In test_study.py check temporal separation, reproducibility under future perturbation, and fills. Preserve results.json. Write derived records separately and summarize all evaluation windows, including any underperformance.

## Implementation and reproduction

Use the [isolated Python environment](README.md#historical-training-only) from the first experiment. Run from the repository root. No network access or exchange keys are required.

```powershell
$env:PYTHONPATH = "apps/api/src"
# Only in the disposable historical training environment described in README.md.
$python = "artifacts/quant-refit/Scripts/python"
$env:INSIGHTAXIS_OFFLINE_REFIT = "1"
& $python -m research.quant.panel
& $python -m research.quant.study --output artifacts/quant-followup/study.json
& $python -m research.quant.summarize artifacts/quant-followup/study.json artifacts/quant-followup/summary.csv
& $python -m pytest research/quant -q
Remove-Item Env:INSIGHTAXIS_OFFLINE_REFIT
```

The first command refits nine independent PatchTST models. It stores weights, forecast arrays, sample keys and cutoff records under the ignored artifacts/quant-followup directory. The second command checks the current input hashes and row keys, refits the tree stages and compares policies. Use the complete command sequence in a fresh cache after code or environment changes. Both commands accept --root and --cache. For a partial diagnostic use the same --methods list on both. The original results.json is an immutable regression reference.

### Data and time boundaries

The local Phase 23 UM archive supplies BTC and ETH beginning January 2020. The evidence-v2 spot files supply ADA, AVAX, BCH, BNB, DOGE, LINK, LTC, SOL, TRX and XRP beginning October 2021. All are Binance USDT pairs. The end boundary is March 1, 2025 at 00:00 UTC, inclusive for closes. Input SHA-256 values cover canonical sorted rows of close milliseconds and OHLCV as little-endian float64. Spot and perpetual samples share a crypto class with distinct asset embeddings. The pooled results measure transfer to the same two perpetuals. No spot short is executed.

Four-hour features use complete daily and weekly context. The long weekly support and resistance channels use up to 48 completed prior weeks. Only auxiliary instruments accept a shorter history during warm-up, starting at 12 weeks. All assets share calendar boundaries. Purge the entire 12-bar forecast horizon and leave one additional embargo bar. The same timestamp cannot land on opposite sides of a split for two assets. The test set includes 12 trailing decisions for reversal execution only. These have no forecast score. The replicated barrier study uses only fully observable labels.

### Policies

- **Legacy** reruns the original 50/25/12.5/12.5 chronological split, PatchTST, probability model and threshold selection. The replay must match earlier trade counts, thresholds, candidate totals and net returns within 1e-10 on the overlapping folds. A threshold of 1 means abstention. Eligibility, candidates, acceptances and executed trades differ because trades cannot overlap.
- **Pair and pool** use the identical revised schedule. Train the sequence model on earlier eligible labels with a decision every 12 hours, retaining three epochs and seed 17. The first of two trailing 90-day blocks estimates each horizon and level's residual quantile on BTC and ETH. Apply half of that correction and sort the adjusted quantiles. Compare to constant empirical quantiles from the same calibration block. The second block chooses the sizing rule. Purging shortens both blocks.
- **Payoff model** replaces the binary first-barrier proxy with a regularized LightGBM regression of realized net return until the next EMA reversal, divided by entry sigma and clipped to ±10. Fit only resolved legs before the sizing block, with a one-bar embargo. Unresolved final legs are discarded instead of being liquidated for training. The regressor uses structural, momentum, volatility and multi-timeframe features independent of PatchTST forecasts.
- **Reversal execution** commits size once per 9/21 EMA leg. Enter or flip at the next open and force liquidation on the scheduled final close. Charge both sides of a reversal. Matched fills cost 5 bp commission, 1 bp half-spread and 0.03 times the observed volatility per side. Impact uses the entry decision sigma for barrier trades and the latest decision sigma at each reversal. The native control retains the repository simulator's 2 bp fixed slippage. Neither comparison includes perpetual funding, borrow, latency or capacity. Double-cost runs keep the selected policy fixed.
- **Sizing candidates** are full EMA, volatility scaling capped at one with 1.2% target, half size when the adjusted 12-bar median opposes the EMA, half size when predicted net payoff is negative, and a combination. The combination multiplies the volatility weight by 0.5 plus 0.25 for each favorable model vote. Choose the best average of log growth minus half maximum drawdown across validation markets. Keep EMA unless the improvement exceeds 0.01. No selection uses the outer test. The extra constant-size control uses the selected policy's validation allocation relative to EMA on each instrument. This checks whether size alone explains a difference. It cannot be selected.

### Reading the outputs

The follow-up report contains baseline, zero-cost, doubled-cost, fixed component and selected-policy arms. Each asset starts flat at one unit of equity each fold. Mean allocation measures entry weights held at closes. Intrabar round trips have zero close exposure. Turnover is a two-sided entry-weight approximation. Reported ratios use 2,190 bars per year. The actual return paths reconcile to compounded completed trades.

Paired intervals use 4,000 seeded circular bootstrap resamples of 14-day blocks of the cross-asset mean log return difference. Both assets share block indices. The last block is shortened to the original fold length. These are descriptive conditional intervals. They exclude retraining uncertainty, repeated historical model selection and universe selection. The final 59-day period contains only about four blocks.
