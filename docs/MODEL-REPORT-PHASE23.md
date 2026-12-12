# Phase 23 model report

**Current result, 13 December 2026** · [Recovery audit](MODEL-RECOVERY.md) · [Updated scores and Holm adjustment](MODEL-COMPARISONS.md)

The corrected family has **18 scored attempts out of 436 registrations**. The four additional 5m fits scored all three blocks. Both Kalman forecasts cleared the loss, tracking and lag checks. Neither has qualifying paired replay. Both ARIMA forecasts missed the baselines. No model is enabled.

## Original 432 registrations

The following tables preserve the earlier run and its original adjustment for audit. Use the updated scores above for current comparisons.

**Unvalidated: paper trading only**. No challenger enabled.

Family `c338683ad266d8ce06c95985b29cdd78ddbe0921e7187a3dc6d4219f66c202a5` · [verified inputs](MODEL-COVERAGE.md) · [protocol](MODEL-DESIGN.md).
Local report SHA-256 `e165dfb6c3c4d0724764625967428dcfced39d1cd77cfa04cf1e9ad8cb2f4af6`. 432 registered trials, 1432 Holm comparisons including unavailable primary tests. Binance USD-M perpetuals. Nominal costs are 10 bp fees plus 2 bp slippage per side. Forecast losses are in target units. No trade return estimate or promotion is claimed.

The early era ends before 1 March 2025 UTC. The later era runs from 1 November through 11 December 2026 UTC. A coarser series with a failed parent check in a scoring window is ineligible. Rates observed later lack decision-time publication receipts. No forward evidence was inferred from replay. A missing paired comparison blocks enablement.

| Disabled model | Trials | Reason |
| --- | ---: | --- |
| ARIMA | 20 | 41 days available, 360 minimum |
| ARIMA | 2 | ARIMA convergence or roots |
| ARIMA | 8 | discontinuous OOS calendar |
| ARIMA | 10 | no eligible history |
| GARCH | 8 | 41 days available, 360 minimum |
| GARCH | 4 | discontinuous OOS calendar |
| GARCH | 4 | no eligible history |
| GJR | 8 | 41 days available, 360 minimum |
| GJR | 4 | discontinuous OOS calendar |
| GJR | 4 | no eligible history |
| HAR | 8 | 41 days available, 360 minimum |
| HAR | 4 | forecast gate failed |
| HAR | 4 | no eligible history |
| HMM2 | 4 | 41 days available, 360 minimum |
| HMM2 | 2 | discontinuous OOS calendar |
| HMM2 | 2 | no eligible history |
| HMM3 | 4 | 41 days available, 360 minimum |
| HMM3 | 2 | discontinuous OOS calendar |
| HMM3 | 2 | no eligible history |
| Kalman | 20 | 41 days available, 360 minimum |
| Kalman | 2 | Kalman nonconvergence |
| Kalman | 8 | discontinuous OOS calendar |
| Kalman | 10 | no eligible history |
| MAE | 20 | 41 days available, 360 minimum |
| MAE | 8 | discontinuous OOS calendar |
| MAE | 10 | no eligible history |
| MAE | 2 | secondary gate failed |
| MFE | 20 | 41 days available, 360 minimum |
| MFE | 8 | discontinuous OOS calendar |
| MFE | 10 | no eligible history |
| MFE | 2 | secondary gate failed |
| OLS | 20 | 41 days available, 360 minimum |
| OLS | 8 | discontinuous OOS calendar |
| OLS | 10 | no eligible history |
| OLS | 2 | secondary gate failed |
| OU | 2 | 41 days available, 360 minimum |
| OU | 1 | discontinuous OOS calendar |
| OU | 1 | no eligible history |
| PCA | 1 | 41 days available, 360 minimum |
| PCA | 1 | no eligible synchronized four-perpetual era |
| VAR | 20 | 41 days available, 360 minimum |
| VAR | 8 | discontinuous OOS calendar |
| VAR | 10 | no eligible history |
| VAR | 2 | peer gap |
| VAR | 2 | secondary gate failed |
| boost | 20 | 41 days available, 360 minimum |
| boost | 10 | no eligible history |
| boost | 10 | no receipt for decision-time funding publication |
| logistic | 20 | 41 days available, 360 minimum |
| logistic | 10 | no eligible history |
| logistic | 10 | no receipt for decision-time funding publication |
| ridge | 20 | 41 days available, 360 minimum |
| ridge | 8 | discontinuous OOS calendar |
| ridge | 10 | no eligible history |
| ridge | 2 | secondary gate failed |

## Scored comparisons

Baseline loss minus model loss, with paired 95% calendar-block intervals. Positive values favor the model. The local report retains fold effects and secondary checks.

| Contract | Interval | Model / horizon | Reference | n | Baseline | Model | Difference [95%] | Holm p |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: |
| ETH/USDT:USDT | 1d | HAR / 7 | naive | 342 | 0.4613 | 0.24229 | 0.21901 [0.12129, 0.31374] | 0.010341 |
| ETH/USDT:USDT | 1d | HAR / 7 | EWMA | 342 | 0.20994 | 0.24229 | -0.032356 [-0.10225, 0.025896] | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | naive | 360 | 0.41398 | 0.34404 | 0.06994 [-0.046363, 0.17832] | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | EWMA | 360 | 0.35741 | 0.34404 | 0.013366 [-0.033295, 0.05552] | 1 |
| ETH/USDT:USDT | 5m | MAE / 48 | unconditional | 859 | 1.036 | 1.0559 | -0.019951 [-0.040714, -0.001696] | 1 |
| ETH/USDT:USDT | 5m | MFE / 48 | unconditional | 859 | 0.99814 | 1.0094 | -0.011242 [-0.030335, 0.004871] | 1 |
| ETH/USDT:USDT | 5m | ridge / 1 | zero | 103680 | 0.0013625 | 0.0013713 | -8.86e-06 [-1.165e-05, -6.4689e-06] | 1 |
| ETH/USDT:USDT | 5m | ridge / 1 | mean | 103680 | 0.0013636 | 0.0013713 | -7.7327e-06 [-1.0499e-05, -5.3451e-06] | 1 |
| ETH/USDT:USDT | 5m | OLS / 1 | zero | 103680 | 0.0013625 | 0.0013714 | -8.8776e-06 [-1.1673e-05, -6.4829e-06] | 1 |
| ETH/USDT:USDT | 5m | OLS / 1 | mean | 103680 | 0.0013636 | 0.0013714 | -7.7503e-06 [-1.0523e-05, -5.3587e-06] | 1 |
| BTC/USDT:USDT | 1d | HAR / 7 | naive | 342 | 0.50945 | 0.15243 | 0.35703 [0.25245, 0.46051] | 5.507e-08 |
| BTC/USDT:USDT | 1d | HAR / 7 | EWMA | 342 | 0.15325 | 0.15243 | 0.00081933 [-0.04207, 0.038172] | 1 |
| BTC/USDT:USDT | 1d | HAR / 1 | naive | 360 | 0.44255 | 0.30874 | 0.13381 [0.068597, 0.19854] | 0.05813 |
| BTC/USDT:USDT | 1d | HAR / 1 | EWMA | 360 | 0.34728 | 0.30874 | 0.038538 [0.0093452, 0.068113] | 1 |
| BTC/USDT:USDT | 5m | MAE / 48 | unconditional | 905 | 0.97043 | 0.96971 | 0.00072772 [-0.010576, 0.01173] | 1 |
| BTC/USDT:USDT | 5m | MFE / 48 | unconditional | 905 | 0.97053 | 0.98592 | -0.015388 [-0.029594, -0.0025369] | 1 |
| BTC/USDT:USDT | 5m | ridge / 1 | zero | 103680 | 0.0010837 | 0.0010909 | -7.268e-06 [-9.8607e-06, -5.0104e-06] | 1 |
| BTC/USDT:USDT | 5m | ridge / 1 | mean | 103680 | 0.0010842 | 0.0010909 | -6.7319e-06 [-9.3833e-06, -4.4667e-06] | 1 |
| BTC/USDT:USDT | 5m | OLS / 1 | zero | 103680 | 0.0010837 | 0.0010909 | -7.2836e-06 [-9.881e-06, -5.0225e-06] | 1 |
| BTC/USDT:USDT | 5m | OLS / 1 | mean | 103680 | 0.0010842 | 0.0010909 | -6.7476e-06 [-9.4034e-06, -4.4784e-06] | 1 |
| BTC/USDT:USDT | 5m | VAR / 1 | zero | 103680 | 0.0010837 | 0.0010905 | -6.8888e-06 [-9.6907e-06, -4.452e-06] | 1 |
| BTC/USDT:USDT | 5m | VAR / 1 | mean | 103680 | 0.0010842 | 0.0010905 | -6.3528e-06 [-9.1532e-06, -3.9092e-06] | 1 |
| ETH/USDT:USDT | 5m | VAR / 1 | zero | 103680 | 0.0013625 | 0.0013713 | -8.8285e-06 [-1.141e-05, -6.2518e-06] | 1 |
| ETH/USDT:USDT | 5m | VAR / 1 | mean | 103680 | 0.0013636 | 0.0013713 | -7.7012e-06 [-1.0213e-05, -5.2876e-06] | 1 |

## Interpretation and registry correction

Only 14 trials produced primary comparisons. HAR-RV improved weekly QLIKE over the last-day reference on both crypto contracts. Neither beat both references after Holm adjustment. The excursion fits crossed quantiles. ARIMA and Kalman failed convergence checks. GARCH, HMM and OU could not use a continuous native-checked price series. The PCA universe lacked simultaneous history. No probability comparison had verified publication times. No decision model reached paired shadow replay. No replay, promotion or profitability claim follows from these losses.

Parent family `0c37c99b2bda04a2a69ea08d216756a81c1ba193d27e2c6953fe7a215ac80fac` registered 430 configurations. The first VAR runner truncated only the focal 5m series. Two separately registered corrections aligned both arrays to the same trailing 600 days. Both original failures remain in the count. The table above uses the expanded family including directional Granger tests. Those are within-fit association diagnostics and give no decision permission.

Primary metrics are mean absolute error for OLS, ridge and VAR, pinball loss in ATR units for MFE and MAE, and QLIKE for HAR. The first two use 5m bars and HAR horizons use UTC days. The three 120-day scoring blocks end at the exclusive March 2025 cutoff. Peak model worker working set was 211.07 MiB. This excludes the coordinator and Node subprocess.

## Secondary scores

| Contract | Model | Horizon | Reference | Model MSE | Difference [95%] | Holm p |
| --- | --- | --- | --- | ---: | --- | ---: |
| BTC/USDT:USDT | OLS | 1 | mean | 2.8185e-06 | -4.3661e-08 [-6.263e-08, -2.8547e-08] | 1 |
| BTC/USDT:USDT | OLS | 1 | zero | 2.8185e-06 | -4.5141e-08 [-6.4511e-08, -2.9877e-08] | 1 |
| BTC/USDT:USDT | HAR | 7 | EWMA | 1.2707e-05 | 7.8737e-07 [-2.0315e-06, 3.2025e-06] | 1 |
| BTC/USDT:USDT | HAR | 7 | naive | 1.2707e-05 | 3.537e-05 [1.0562e-05, 7.8002e-05] | 1 |
| ETH/USDT:USDT | VAR | 1 | mean | 4.5951e-06 | -5.0246e-08 [-6.6664e-08, -3.5279e-08] | 1 |
| ETH/USDT:USDT | VAR | 1 | zero | 4.5951e-06 | -5.3895e-08 [-7.0647e-08, -3.8995e-08] | 1 |
| BTC/USDT:USDT | VAR | 1 | mean | 2.8057e-06 | -3.0859e-08 [-4.6713e-08, -1.7725e-08] | 1 |
| BTC/USDT:USDT | VAR | 1 | zero | 2.8057e-06 | -3.2339e-08 [-4.8267e-08, -1.9241e-08] | 1 |
| BTC/USDT:USDT | HAR | 1 | EWMA | 8.3907e-07 | 4.8957e-08 [2.032e-09, 9.3566e-08] | 1 |
| BTC/USDT:USDT | HAR | 1 | naive | 8.3907e-07 | 4.6041e-07 [7.669e-08, 1.1313e-06] | 1 |
| ETH/USDT:USDT | HAR | 1 | EWMA | 3.129e-06 | 1.1873e-07 [-1.0464e-08, 2.4325e-07] | 1 |
| ETH/USDT:USDT | HAR | 1 | naive | 3.129e-06 | 1.5566e-06 [1.4746e-07, 3.7438e-06] | 1 |
| BTC/USDT:USDT | ridge | 1 | mean | 2.8184e-06 | -4.357e-08 [-6.2506e-08, -2.8479e-08] | 1 |
| BTC/USDT:USDT | ridge | 1 | zero | 2.8184e-06 | -4.505e-08 [-6.4376e-08, -2.9809e-08] | 1 |
| ETH/USDT:USDT | OLS | 1 | mean | 4.5884e-06 | -4.3491e-08 [-5.8698e-08, -3.0033e-08] | 1 |
| ETH/USDT:USDT | OLS | 1 | zero | 4.5884e-06 | -4.7139e-08 [-6.2287e-08, -3.3842e-08] | 1 |
| ETH/USDT:USDT | HAR | 7 | EWMA | 4.7149e-05 | 1.6052e-06 [-6.4535e-06, 9.2038e-06] | 1 |
| ETH/USDT:USDT | HAR | 7 | naive | 4.7149e-05 | 0.00013274 [2.9596e-05, 0.00028462] | 1 |
| ETH/USDT:USDT | ridge | 1 | mean | 4.5883e-06 | -4.339e-08 [-5.8568e-08, -2.9961e-08] | 1 |
| ETH/USDT:USDT | ridge | 1 | zero | 4.5883e-06 | -4.7038e-08 [-6.2156e-08, -3.3766e-08] | 1 |

| Contract | Excursion | Crossings | Coverage at 10 / 25 / 50 / 75 / 90% |
| --- | --- | ---: | --- |
| BTC/USDT:USDT | MAE | 20 | 0.117 / 0.256 / 0.512 / 0.765 / 0.893 |
| BTC/USDT:USDT | MFE | 23 | 0.105 / 0.239 / 0.493 / 0.736 / 0.886 |
| ETH/USDT:USDT | MFE | 18 | 0.126 / 0.244 / 0.503 / 0.750 / 0.894 |
| ETH/USDT:USDT | MAE | 37 | 0.106 / 0.242 / 0.480 / 0.711 / 0.874 |
