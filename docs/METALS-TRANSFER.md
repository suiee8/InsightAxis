# Gold and silver historical transfer experiment

This offline experiment tests whether older spot quotes improve next-bar forecasts for Binance perpetuals. Binance continues to supply live prices. The experiment does not change the trading engine, signal thresholds, registered paper studies or their holdout.

## Data and scope

* The [public mirror](https://huggingface.co/datasets/Henrik404/dukascopy-ticks/tree/5b39dfc0a8f0eb7196bf092807aba9a15912d54a) attributes its bid and ask ticks to Dukascopy. Its license is listed as unknown. Keep raw data out of the repository. The direct feed returned HTTP 429. SHA-256 verifies agreement with the pinned mirror, without independent confirmation by Dukascopy.
* The importer permits only XAUUSD and XAGUSD partitions from January 2016 through February 2025. The mirror's points file gives a divisor of 1,000 for both metals. After timestamp and spread checks, each UTC quarter hour uses the midpoint of its last bid and ask. Intervals without quotes stay missing. Any missing interval resets the return window.
* Binance XAUUSDT and XAGUSDT perpetual closes cover 1 November through 15 December 2026 UTC. Each native 15-minute close must agree with the 1-minute archive. Six silver open discrepancies were recorded. The regression consumes closes only.
* Spot and perpetual returns are computed independently. No price levels are joined across sources, contracts or gaps. The sealed interval from 1 March 2025 to 1 November 2026 is excluded before data retrieval.

## Method

Each metal has two independent ridge regressions with the same penalty of one and five prior 15-minute percentage log returns as predictors. The baseline uses Binance alone. The challenger gives each source half the total weight, retaining the baseline total weight so the longer history cannot dominate by row count. Each forecast uses only completed bars. The coefficients stay fixed within a test week.

| Binance training through UTC | Seven-day gap | Test dates UTC |
| --- | --- | --- |
| 17 Nov | 18–24 Nov | 25 Nov–1 Dec |
| 24 Nov | 25 Nov–1 Dec | 2–8 Dec |
| 1 Dec | 2–8 Dec | 9–15 Dec |

These are retrospective expanding-window tests. The final week was also used in earlier exploratory work. No parameters were selected using this comparison. Directional accuracy excludes unchanged closes, with a zero forecast counted as incorrect on a moving bar. Mean absolute error includes all 2,016 bars per market. The paired bootstrap samples 21 UTC days with replacement 10,000 times using seed 104729. Its interval is descriptive and may understate uncertainty across market regimes. The evaluation measures return forecasts only. It does not model trading fees, slippage, funding or profitability.

## Reproduction

Run from the checkout root. The first command downloads approximately 4.15 GB in 220 monthly files on a cold cache. It retains compact bars and receipts locally. The second command requires the existing Binance coverage manifests and their checksummed archives.

```powershell
apps/api/.venv/Scripts/python.exe scripts/research/dukascopy_history.py
apps/api/.venv/Scripts/python.exe scripts/research/metals_transfer.py
apps/api/.venv/Scripts/python.exe -m pytest -q scripts/research/test_metals_transfer.py scripts/research/test_matched_history.py
```

Local outputs under `data/quant-research/dukascopy` include `backtest.json` with model coefficients and input hashes, plus per-metal CSVs with bar opening times, realized returns and both forecasts.

## Results for the run on 17 December 2026

All 220 monthly source hashes matched. The gold series supplied 518,331,736 ticks, 216,479 quarter-hour bars and 202,215 continuous training examples. Silver supplied 132,277,789 ticks, 216,446 bars and 202,175 examples.

| Market | Moving bars | Binance correct | Augmented correct | Accuracy change | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Gold | 2,004 | 988 (49.30%) | 996 (49.70%) | +0.40 pp | −0.50 to +1.40 pp |
| Silver | 1,847 | 923 (49.97%) | 929 (50.30%) | +0.32 pp | −0.54 to +1.10 pp |

Changes use unrounded values. Always predicting up scored 50.45% on gold and 50.89% on silver. Neither model beat that simple directional baseline. Both intervals include zero.

| Test week beginning | Gold Binance | Gold augmented | Silver Binance | Silver augmented |
| --- | ---: | ---: | ---: | ---: |
| 25 Nov | 49.40% | 49.70% | 48.23% | 47.42% |
| 2 Dec | 47.83% | 48.58% | 52.23% | 52.87% |
| 9 Dec | 50.68% | 50.83% | 49.42% | 50.58% |

| Mean absolute error in basis points | No change | Binance | Augmented | Relative reduction vs Binance |
| --- | ---: | ---: | ---: | ---: |
| Gold | 10.2177 | 10.2147 | 10.1980 | 0.16% |
| Silver | 19.0019 | 19.0588 | 19.0198 | 0.20% |

Gold improved slightly on all three weeks. Silver lost directional accuracy in the first week and its overall error still exceeded the no-change forecast. Keep both models offline. A fresh forward comparison is needed before relying on either model for signals.

## Feature selection on 17 December 2026

No additional feature qualified for retention. The baseline here is the offline model trained on both Binance and Dukascopy. Its predictions on the original 2,016 bars per metal matched the previous run within 1e-13 percentage points. Each test added one feature group at a time with the same source weights, penalty and training windows.

The additional 96 bars on 16 December came from Binance USD-M REST. Their native 15-minute closes agreed with aggregations of two separate 12-hour minute requests. The corresponding daily archives were still unavailable. This extension stays separate from the original archive manifests.

### Comparison

The table shows directional accuracy from 25 November through 16 December inclusive. It includes selection and confirmation. Each metal has 2,112 targets, including 12 flat gold bars and 172 flat silver bars omitted from direction scoring. Mean absolute error in basis points includes flat bars.

| Added group | Gold accuracy | Gold error | Silver accuracy | Silver error |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 50.19% | 10.3036 | 50.52% | 19.2677 |
| Session | 50.48% | 10.3042 | 49.74% | 19.2774 |
| Volatility | 50.00% | 10.2980 | 50.21% | 19.2686 |
| Gold–silver relative returns | 51.14% | 10.3005 | 50.26% | 19.2845 |
| Dollar index | 50.48% | 10.3107 | 50.77% | 19.2896 |
| US 10-year yield | 50.67% | 10.2962 | 50.88% | 19.2649 |

Session features interact the previous return with fixed UTC blocks starting at 00, 07, 13, 17 and 22 hours and a separate weekend category. These approximate trading sessions without holiday or daylight-saving adjustments. Volatility compares the most recent absolute return to the root mean square of the preceding four, interacting that flag with recent returns. Relative returns use the difference between metals over one and five completed bars when synchronized. Missing peer history gives a neutral input.

Daily Yahoo Finance series DX-Y.NYB and ^TNX supply the dollar index log change and the change in 10-year yield, each with a sign interaction with the previous bar. Daily observations become eligible two UTC calendar days after their date and expire after three additional days. Missing values are neutral. These are historical downloads without point-in-time revision records. Inputs for each eligible era were fetched separately.

### Retention decision

Selection on 25 November–8 December required higher directional accuracy and lower mean absolute error. The eligible group with the most correct calls advanced, breaking ties by lower error. Retention required both improvements on 9–16 December and a positive lower bound in a 95% paired UTC-day bootstrap for accuracy. The first seven confirmation days had appeared in earlier research. Eight days provide limited evidence.

* Gold relative returns added 18 correct calls during selection and two during confirmation (397 vs 395 out of 759). The confirmation gain of 0.26 percentage points had an interval of −2.89 to +3.27 points. The yield feature reduced overall error most but ranked below relative returns on selection accuracy.
* No silver group passed selection. The yield feature added two correct calls but raised selection error from 19.430507 to 19.430560 basis points. Its subsequent gain is exploratory. The dollar feature added 15 correct calls during selection and lost ten during confirmation.

Reproduce with `apps/api/.venv/Scripts/python.exe scripts/research/metals_features.py` after the archive import. Results in `data/quant-research/dukascopy/features` include raw response receipts, prediction CSVs and `report.json`. Only baseline coefficients are retained in this run. No feature is enabled for live inference.

## XGBoost and LightGBM comparison on 17 December 2026

Neither tree model qualified for retention. The comparison uses the same 2,112 Binance bars per metal as the feature study, from 25 November through 16 December 2026 UTC. The ridge predictions reproduced the recorded values to within 1e-13 percentage points. These dates have been examined before, so this comparison is retrospective.

| Metal | Model | Correct directions | Accuracy | Mean absolute error (bp) | Final eight days accuracy |
| --- | --- | ---: | ---: | ---: | ---: |
| Gold | Ridge | 1,054 / 2,100 | 50.19% | 10.3036 | 52.04% |
| Gold | XGBoost | 1,026 / 2,100 | 48.86% | 10.3693 | 50.20% |
| Gold | LightGBM | 1,017 / 2,100 | 48.43% | 10.3552 | 48.22% |
| Silver | Ridge | 980 / 1,940 | 50.52% | 19.2677 | 51.16% |
| Silver | XGBoost | 969 / 1,940 | 49.95% | 19.3173 | 49.57% |
| Silver | LightGBM | 960 / 1,940 | 49.48% | 19.3234 | 48.84% |

For each completed 15-minute bar, the forecast sign predicts whether the next close will rise or fall. Direction scoring skips unchanged closes. Always forecasting up would have had 1,055 correct calls for gold and 989 for silver, one and nine more than ridge respectively. Forecast error includes flat bars. The models do not simulate entries, exits or trading costs.

The baseline uses five lagged returns. The two regressors take those same returns plus all five feature groups together. Both use 80 trees, depth three, learning rate 0.05, minimum child weight 20, L2 penalty one and seed 104729. Each source contributes half the training weight. The three expanding fits use the same seven-day gap as before. Fixed settings avoid tuning against these results. Other settings could perform differently.

Both higher direction accuracy and lower error were required over 25 November–8 December for selection. A candidate also needed both improvements on 9–16 December and a positive 95% lower bound for the paired accuracy difference. Neither model passed selection for either metal. Only evaluation records were saved under `data/quant-research/dukascopy/boosting`. The live system was unchanged.

Run after the feature study from the checkout root in an isolated environment.

```powershell
uv run --isolated --locked --project apps/api --group research --with xgboost==3.1.3 --with lightgbm==4.6.0 python scripts/research/metals_boosting.py
```
