# InsightAxis · Phase 0 direction audit

**The corrected rolling model missed the non-up baseline by three calls.** From November 1 through December 29, 2026, it got 2,741 of 5,254 right. Always predicting non-up got 2,744 right. These dates were already examined. This audit establishes neither a predictive edge nor profitability.

[Completed Colab run](https://colab.research.google.com/drive/19k8tZfjqcVFKeBLWDiwS4tL8jNAEnExT) · [All scores](results/scores.csv) · [Monthly checks](results/folds.csv) · [Experiment log](results/experiments.csv)

## What changed

A call is made 60 minutes before a one-hour candle opens. A close above the open counts as up. Flat closes count as non-up. All calls use a 0.50 threshold. The original activity check required every minute to be active for 14 hours, including **two hours after the call**. The corrected check requires positive volume, quote volume and trades and complete contract fields for only the 720 closed minutes ending at the call.

| November–December comparison | Hours | Rolling | Balanced accuracy | Brier loss | Hourly control | Always non-up |
|---|---:|---:|---:|---:|---:|---:|
| Original screen reproduced | 5,238 | 51.95% | 51.13% | 0.249636 | 50.90% | 52.18% |
| Original fits, corrected scoring | 5,254 | 52.00% | 51.15% | 0.249587 | 50.95% | 52.23% |
| Corrected training and scoring | 5,254 | **52.17%** | 51.31% | 0.249570 | 51.08% | **52.23%** |

The 16 restored hours were all silver. Six failed activity only during the lead hour, eight only in the target hour and two in both. All had recorded opening and closing prices. Rolling and non-up each got 11 of those 16 right. Correcting the training screen changed 41 calls on the original sample, with 25 gains and 16 losses. That explains the nine additional hits from refitting. The original filter biased which hours were scored, but removing it did not reverse the ranking.

## Market comparison

Accuracy by Binance USD-M contract, 60-minute lead and 60-minute horizon. The first two columns of scores use the old population. All remaining scores use the corrected population. The past majority called non-up in every recent case. Previous direction uses the last completed hour at call time. Momentum uses the trailing four hours ending at that same cutoff.

| Market | Old → new hours | Old rolling | Old non-up | New rolling | Hourly | Non-up | Past majority | Always up | Previous | Momentum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| BTCUSDT | 1,390 → 1,390 | 51.22% | 52.95% | 51.29% | 50.86% | 52.95% | 52.95% | 47.05% | 48.85% | 47.19% |
| ETHUSDT | 1,390 → 1,390 | 53.09% | 51.58% | 53.31% | 52.30% | 51.58% | 51.58% | 48.42% | 48.99% | 46.91% |
| XAUUSDT | 1,390 → 1,390 | 50.07% | 50.29% | 50.43% | 49.14% | 50.29% | 50.29% | 49.71% | 51.44% | 50.07% |
| XAGUSDT | 1,068 → 1,084 | 53.84% | 54.40% | 54.06% | 52.31% | 54.61% | 54.61% | 45.39% | 52.68% | 49.54% |
| **All** | **5,238 → 5,254** | **51.95%** | **52.18%** | **52.17%** | **51.08%** | **52.23%** | **52.23%** | **47.77%** | **50.36%** | **48.36%** |

Across June 1 through December 29, original rolling and hourly each scored 51.22% on 18,871 hours. Correcting both screens gave rolling 51.23%, hourly 51.29% and non-up 51.56% on 18,942 hours. ETH's recent difference shrank to 50.71% versus 50.55% for non-up over that broader, overlapping period. No market was selected for further testing.

## Leakage findings

- **Failed the original eligibility check.** The historical Hourly/assemble.py and Staggered/reduce.py used activity through target close. The replacement in [boundary.py](boundary.py) selects each training and evaluation row before computing its outcome. With target open T, contract and peer inputs use [T−780 min, T−60 min). The label uses the open at T and the close of minute T+59. Missing endpoints would remain unscored. No scored-period endpoints were missing.
- **Passed timestamp and replication checks.** The local preparation verified 652 archive receipts and 8,326,974 one-minute feed records, including references. Each opening time lies on a UTC minute and each close is 59,999 ms later. All 11 training months matched the archived rolling cross-products. All 18,871 original hourly and rolling decisions matched. Maximum absolute probability difference was below 2 × 10⁻¹⁶.
- **Passed the scaling and split checks.** Feature scaling uses each closed window and fixed transformations. Means, scales, flat frequencies and coefficients use only training months. Five-minute staggered labels enter by close time. Each of seven fits used labels closed by the UTC month boundary. Omitting the first 13 target hours kept even the earliest test input at or after that boundary. A verification script initially compared June with July by index. The log records the failure and the corrected date-based check.
- **Publication timing remains uncertain.** Open interest, position ratios and published funding rates are absent from the rolling feature set. The model uses index, mark and premium candles, with missing-reference flags. Historical timestamps establish candle close times. They cannot prove when a venue first published the final values or whether it revised them. Results assume the last closed minute was available at the call. A real-time availability claim would require timestamped receipts.
- **Selection remains retrospective.** The original study designated the blend as primary. Rolling was highlighted after examining results. This audit holds the requested comparator fixed. Its exact regularized linear equations are required to separate the activity change from an estimator change. No new model family or threshold was searched. Archived comparator calls appear only on their original keys in the score file. No missing comparator predictions were filled.

## Reproduction and boundaries

Run [the self-contained notebook](InsightAxis-Phase0.ipynb) on free Colab CPU. It restores 30 checksummed monthly Parquet files, runs six tests, recomputes the comparison and downloads monthly calls, scores, fold checks and the experiment log. Each execution begins with the three preparation checks. The delivered run used Python 3.13.18 and NumPy 2.4.6. The returned ZIP matched the displayed SHA-256 `d99ae4e25b049b4f043cba541511523a85470543553d1964281232fe65c7cdbe`.

For a raw rebuild, use Python 3.13 with [requirements.txt](requirements.txt) from this directory. Run `python prepare.py`, `python test_phase0.py`, `python verify.py` and `python bundle.py` in order. The preparation reads the repository's local historical study under `artifacts/direction-20261231/work` and the earlier PriceAction source cache identified in `artifacts/price-action-20261231/LOCAL-DATA.txt`. Those raw caches are machine-specific. The notebook works without them. The repository revision was `ed690a0a76a762e777d89b93a2c99caa9cbb6929`. The study files are separately checksum-verified.

In the score file, `archive` reproduces the old screen, `rescore` changes only scoring and `corrected` changes both. The `added` and `common_refit` rows break down the corrected population. The calls and folds use integer UTC minutes since the Unix epoch. The training counts include overlapping windows and do not represent independent observations.

**Stopped after Phase 0.** No live model changes, forward-test access, trading decisions or Phase 1 experiments.
