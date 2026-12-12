# Phase 23 recovery audit · 13 December 2026

**18 scored attempts across 436 registrations. No model enabled.** The original 14 comparisons with usable trial results remain intact. Four separately registered retries recovered all four unresolved numerical failures. Six attempts in the cumulative ledger are retained failures with scored replacements, including the earlier VAR alignment repair. Across the 430 original configurations, 412 still have no score.

[Updated comparison table](MODEL-COMPARISONS.md) · [Original report](MODEL-REPORT.md) · [Approved protocol](MODEL-DESIGN.md) · [Archive coverage](MODEL-COVERAGE.md)

## What kept 418 original attempts from scoring?

The first blocking condition in the original report determines the count. Several rows have additional blockers. A missing result has no estimated effect.

| First recorded blocker | Attempts | Evidence and disposition |
| --- | ---: | --- |
| Recent era too short | 215 | Independent calendar check found 41 contiguous days, 1 November through 11 December 2026 UTC. Three blocks require at least 360 days. Some 48-bar plan studies require longer. |
| No early metals history | 107 | No eligible pre-March-2025 XAU or XAG perpetual partitions. No spot proxies or spliced eras. |
| Common PCA universe absent | 1 | The early era lacks simultaneous coverage of all four perpetuals. The recent attempt is already in the first row. |
| Native candle conflict | 69 | Both contracts have only February 2025, or 28 days, continuously accepted at each coarse interval ending at the fixed cutoff. The daily close check also applies to GARCH and HMM. |
| Missing publication time | 20 | Funding event timestamps cannot establish when features were available. Sixteen classifier attempts also have only 28 accepted days. The four 5m attempts have enough calendar days but no admissible publication receipts. |
| Peer buffer mismatch | 2 | Original VAR failures already have aligned, separately counted replacements in the 14 scored trials. |
| ARIMA convergence or roots | 2 | Scored after numerical repair. Both fail the MAE and MSE requirements. |
| Kalman nonconvergence | 2 | Scored after numerical repair. Both require a matching paired replay before eligibility. |

The old runner used hard-coded exclusions for the recent era, early metals, PCA and classifiers. The new [audit](../scripts/research/phase23_audit.py) independently walks the pinned calendar backwards for each registration, checking the interval, cutoff and actual block width. It rejects a stale calendar exclusion or a scored trial crossing a known gap. The frozen runner remains unchanged. Future data requires a fresh registration.

## Archive investigation

The 360-day window is 6 March 2024 through 28 February 2025 UTC. Reconciliation found 18 conflicting native bars across BTC and ETH. Per asset, three 15m bars, three hourly bars, two 4h bars and one daily bar disagreed with the corresponding 5m aggregates. On 28 October 2024 prices differed. On 29 January 2025 volumes and taker-buy volumes differed, with additional price conflicts at 15m.

All 20 separately downloaded daily files for those two days, two contracts and five intervals passed the importer checksum and receipt checks. Each matched its own monthly series exactly. The cross-interval discrepancies persisted. Both affected months remain quarantined for the affected intervals. No volume fields were dropped and no different dates were selected. The audit stores per-bar field names, receipt digests and per-registration coverage locally. No input in the protected interval from 1 March 2025 to 1 November 2026 was opened.

## Numerical repair and results

The original routines used unscaled small log returns or log prices and the default state-space optimizer. They aborted at a failed refit. Original ARIMA errors combined convergence and root failures, so individual causes cannot be distinguished retrospectively. The [correction worker](../scripts/research/recover_diagnostics.py) uses a single predetermined Powell likelihood fit with up to 300 iterations and training-only location and standard deviation. It restores original units before comparison. Kalman uses exact diffuse initialization. This does not isolate which numerical change mattered.

Both 600-day inputs were rebuilt from receipt-verified 5m partitions. Four new IDs were registered before fitting. Each completed 52 weekly fits, 1,000 training observations per fit and 103,680 predictions over three 120-day blocks. The seven-day embargo and five-bar purge are unchanged. Filters see only observations before each forecast. Every fit must converge with finite likelihood, valid ARIMA roots or positive full-rank Kalman covariance. Some ARIMA starting values triggered statsmodels warnings and were initialized at zero. The final estimates passed the root checks. No failed week was discarded.

| 5m contract | Kalman RMSE reduction vs EMA | vs HMA | Lag in bars, Kalman / EMA / HMA | Tracking RMSE, Kalman / EMA / HMA |
| --- | ---: | ---: | --- | --- |
| BTC/USDT:USDT | 56.06% | 41.79% | 0 / 0 / 2 | 0.000114 / 0.003434 / 0.002351 |
| ETH/USDT:USDT | 57.04% | 42.62% | 0 / 0 / 3 | 0.000104 / 0.004494 / 0.003047 |

RMSE reductions use one minus the square root of the model-to-baseline MSE ratio. All three folds favored Kalman against each moving average. These tests measure next-log-close tracking against lagged references. They do not establish directional edge or a return after costs. The registered family has no matching 5m paired champion, structural ablation and funding-qualified replay for this use. The existing four-hour study cannot supply that comparison. No stop smoothing, paper activation, promotion or live policy change was made. The cost assumption remains 10 bp fee plus 2 bp adverse slippage per side.

The [combined report](../scripts/research/publish_recovery.py) retains the old 1,432 tests, adds 12 comparisons for the four retries and reserves 4,160 missing directional Granger tests at p = 1 for 40 unscored VAR attempts across 52 weekly fits and two directions. The old calculation counted only observed Granger tests. Holm now covers 5,604 comparisons. Every previous primary and MSE adjusted p-value was checked for nondecrease. The per-trial rows retain their original results. The current report contains the expanded adjustment.

## Verification and reproduction

Peak model worker working set was 189.98 MiB. The largest observed increase over the post-import peak was 28.10 MiB. Maximum measured fit and filter time was 1.298 seconds rounded up. The research suites passed 14 tests and the API perpetual suite passed five. Tests include future perturbation, embargo, exclusion, fixed retry scope and missing comparisons. The API verified the new report digest on all 20 contract and timeframe combinations.

Run from the repository root with the existing local manifests, verified archive and locked Windows research environment. The first command checks the additional daily archives and downloads missing named receipts. Existing checkpoints are reused. Retrieval timestamps and runtime measurements are part of local evidence, so a new acquisition or new run can produce different digests. Publication is pinned to this audited family and rejects changed inputs. The original register and report are required.

```powershell
$env:PYTHONPATH = "apps/api/src;scripts/research"
$env:OPENBLAS_NUM_THREADS = "1"
$env:OMP_NUM_THREADS = "1"
data/quant-research/runtime/Scripts/python.exe scripts/research/phase23_audit.py --fetch-days
data/quant-research/runtime/Scripts/python.exe scripts/research/recover_diagnostics.py
data/quant-research/runtime/Scripts/python.exe scripts/research/publish_recovery.py
data/quant-research/runtime/Scripts/python.exe -m pytest -q scripts/research/test_recovery.py scripts/research/test_phase23.py scripts/research/test_perp_archive.py
apps/api/.venv/Scripts/python.exe -m pytest -q apps/api/tests/test_perp_models.py
```
