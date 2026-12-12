# Phase 24 model report

**Unvalidated: paper trading only.** No new challenger is enabled. Historical evidence is development only.

Family `a028f3eb1661cead8d7a2ff5dcc3b3e25853d7925de61d6a5868050ba1509f0d` · report `8552e1dab68b6d0cdd4cbf3b4f202d3c4a2b91186b01afea30d1471a321b6bff` · [inventory](MODEL-COVERAGE.md) · [design](MODEL-DESIGN.md).

191 new trials plus 436 preserved attempts. Holm covers 6004 tests including missing references at p = 1. Barrier descriptions reserve two slots each without making an inferential improvement claim. Earlier tests were recomputed in the combined artifact. Only observations recorded forward after registration can confirm a new model.

Peak single Python scoring worker 245.35 MiB excluding coordinator and Node. All series end before 12 December 2026 UTC.

## Disabled trials and descriptive estimates

| Model | Count | Gate or limitation |
| --- | ---: | --- |
| GARCH | 2 | 338 continuous days, 360 OOS days required |
| GARCH | 2 | 345 continuous days, 360 OOS days required |
| GARCH | 4 | 679 checked days, short fit plus embargo and OOS |
| GJR | 2 | 338 continuous days, 360 OOS days required |
| GJR | 2 | 345 continuous days, 360 OOS days required |
| GJR | 4 | 679 checked days, short fit plus embargo and OOS |
| HAR | 2 | 338 continuous days, 360 OOS days required |
| HAR | 2 | 345 continuous days, 360 OOS days required |
| HAR | 3 | forecast gate failed |
| HAR | 1 | secondary gate failed |
| HMM2 | 1 | 338 continuous days, 360 OOS days required |
| HMM2 | 1 | 345 continuous days, 360 OOS days required |
| HMM2 | 2 | 679 checked days, short fit plus embargo and OOS |
| HMM3 | 1 | 338 continuous days, 360 OOS days required |
| HMM3 | 1 | 345 continuous days, 360 OOS days required |
| HMM3 | 2 | 679 checked days, short fit plus embargo and OOS |
| Kalman | 2 | 314 continuous days, 360 OOS days required |
| Kalman | 5 | 338 continuous days, 360 OOS days required |
| Kalman | 3 | 345 continuous days, 360 OOS days required |
| Kalman | 1 | forecast gate failed |
| Kalman | 7 | paired replay unavailable |
| Kalman | 2 | short Kalman fit |
| MAE | 2 | 314 continuous days, 360 OOS days required |
| MAE | 3 | 338 continuous days, 360 OOS days required |
| MAE | 1 | 338 continuous days, 5292 OOS days required |
| MAE | 1 | 338 continuous days, 882 OOS days required |
| MAE | 1 | 345 continuous days, 360 OOS days required |
| MAE | 1 | 345 continuous days, 5292 OOS days required |
| MAE | 1 | 345 continuous days, 882 OOS days required |
| MAE | 2 | 679 continuous days, 5292 OOS days required |
| MAE | 2 | 679 continuous days, 882 OOS days required |
| MAE | 2 | secondary gate failed |
| MAE | 4 | short excursion training before first block |
| MFE | 2 | 314 continuous days, 360 OOS days required |
| MFE | 3 | 338 continuous days, 360 OOS days required |
| MFE | 1 | 338 continuous days, 5292 OOS days required |
| MFE | 1 | 338 continuous days, 882 OOS days required |
| MFE | 1 | 345 continuous days, 360 OOS days required |
| MFE | 1 | 345 continuous days, 5292 OOS days required |
| MFE | 1 | 345 continuous days, 882 OOS days required |
| MFE | 2 | 679 continuous days, 5292 OOS days required |
| MFE | 2 | 679 continuous days, 882 OOS days required |
| MFE | 2 | secondary gate failed |
| MFE | 4 | short excursion training before first block |
| OU | 1 | 345 continuous days, 360 OOS days required |
| OU | 1 | ratio half-life outside bounds |
| PCA | 1 | four required contracts lack simultaneous fit plus OOS history |
| barrier | 20 | descriptive only, no paired policy replay |
| barrier | 36 | incomplete blocks, descriptive only |
| boost | 2 | 314 continuous days, 360 OOS days required |
| boost | 3 | 338 continuous days, 360 OOS days required |
| boost | 1 | 338 continuous days, 5292 OOS days required |
| boost | 1 | 338 continuous days, 882 OOS days required |
| boost | 1 | 345 continuous days, 360 OOS days required |
| boost | 1 | 345 continuous days, 5292 OOS days required |
| boost | 1 | 345 continuous days, 882 OOS days required |
| boost | 2 | 679 continuous days, 5292 OOS days required |
| boost | 2 | 679 continuous days, 882 OOS days required |
| boost | 1 | comparable OI/funding outcomes [0, 18, 12] of [57, 58, 58], below support |
| boost | 1 | comparable OI/funding outcomes [0, 20, 13] of [57, 58, 58], below support |
| boost | 1 | comparable OI/funding outcomes [0, 221, 169] of [704, 704, 705], below support |
| boost | 1 | comparable OI/funding outcomes [0, 224, 169] of [704, 704, 705], below support |
| boost | 1 | comparable OI/funding outcomes [0, 74, 54] of [234, 234, 234], below support |
| boost | 1 | comparable OI/funding outcomes [0, 75, 53] of [234, 234, 234], below support |
| logistic | 2 | 314 continuous days, 360 OOS days required |
| logistic | 3 | 338 continuous days, 360 OOS days required |
| logistic | 1 | 338 continuous days, 5292 OOS days required |
| logistic | 1 | 338 continuous days, 882 OOS days required |
| logistic | 1 | 345 continuous days, 360 OOS days required |
| logistic | 1 | 345 continuous days, 5292 OOS days required |
| logistic | 1 | 345 continuous days, 882 OOS days required |
| logistic | 2 | 679 continuous days, 5292 OOS days required |
| logistic | 2 | 679 continuous days, 882 OOS days required |
| logistic | 1 | comparable OI/funding outcomes [0, 18, 12] of [57, 58, 58], below support |
| logistic | 1 | comparable OI/funding outcomes [0, 20, 13] of [57, 58, 58], below support |
| logistic | 1 | comparable OI/funding outcomes [0, 221, 169] of [704, 704, 705], below support |
| logistic | 1 | comparable OI/funding outcomes [0, 224, 169] of [704, 704, 705], below support |
| logistic | 1 | comparable OI/funding outcomes [0, 74, 54] of [234, 234, 234], below support |
| logistic | 1 | comparable OI/funding outcomes [0, 75, 53] of [234, 234, 234], below support |

## Forecast comparisons

Loss reduction is reference minus model. Positive values favor the model. Kalman uses squared log-price errors for its RMSE gate. HAR uses QLIKE. Excursion models use pinball loss.

| Contract | Interval | Model / horizon | Reference | n | Reduction [95%] | Raw p | Holm p |
| --- | --- | --- | --- | ---: | --- | ---: | ---: |
| BTC/USDT:USDT | 1d | HAR / 1 | naive  | 360 | 0.145144 [0.0860969, 0.208666] | 3.4948e-06 | 0.020892 |
| BTC/USDT:USDT | 1d | HAR / 1 | EWMA  | 360 | 0.0657933 [0.0122874, 0.124382] | 0.011761 | 1 |
| BTC/USDT:USDT | 1d | HAR / 1 | naive MSE | 360 | 1.14295e-08 [-1.6857e-07, 2.0574e-07] | 0.44677 | 1 |
| BTC/USDT:USDT | 1d | HAR / 1 | EWMA MSE | 360 | 3.71806e-07 [5.79069e-09, 1.034e-06] | 0.11319 | 1 |
| BTC/USDT:USDT | 1d | HAR / 7 | naive  | 342 | 0.589465 [0.330055, 0.949153] | 0.0001077 | 0.64202 |
| BTC/USDT:USDT | 1d | HAR / 7 | EWMA  | 342 | 0.0395776 [-0.0365337, 0.119936] | 0.16508 | 1 |
| BTC/USDT:USDT | 1d | HAR / 7 | naive MSE | 342 | 1.71177e-05 [1.85644e-06, 4.21829e-05] | 0.066782 | 1 |
| BTC/USDT:USDT | 1d | HAR / 7 | EWMA MSE | 342 | 1.48737e-06 [-1.46174e-06, 4.24788e-06] | 0.14579 | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | naive  | 360 | 0.13605 [0.0568947, 0.230051] | 0.0024868 | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | EWMA  | 360 | 0.029499 [-0.0258285, 0.0959383] | 0.18062 | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | naive MSE | 360 | -1.6151e-08 [-2.16485e-07, 1.57279e-07] | 0.56637 | 1 |
| ETH/USDT:USDT | 1d | HAR / 1 | EWMA MSE | 360 | 2.62801e-07 [4.85582e-09, 6.05633e-07] | 0.053172 | 1 |
| ETH/USDT:USDT | 1d | HAR / 7 | naive  | 342 | 0.571156 [0.252939, 1.05898] | 0.0042245 | 1 |
| ETH/USDT:USDT | 1d | HAR / 7 | EWMA  | 342 | 0.0158283 [-0.0744648, 0.129056] | 0.3814 | 1 |
| ETH/USDT:USDT | 1d | HAR / 7 | naive MSE | 342 | 1.54004e-05 [-1.26489e-06, 3.58626e-05] | 0.053569 | 1 |
| ETH/USDT:USDT | 1d | HAR / 7 | EWMA MSE | 342 | 1.15938e-06 [-8.30194e-06, 1.30859e-05] | 0.41949 | 1 |
| BTC/USDT:USDT | 5m | MFE / 48 | unconditional  | 923 | 0.00410323 [-0.0194879, 0.0257161] | 0.36965 | 1 |
| ETH/USDT:USDT | 5m | MFE / 48 | unconditional  | 890 | -0.00771931 [-0.0275946, 0.00952672] | 0.80113 | 1 |
| BTC/USDT:USDT | 5m | MAE / 48 | unconditional  | 923 | -0.0111634 [-0.0375545, 0.0103157] | 0.82147 | 1 |
| ETH/USDT:USDT | 5m | MAE / 48 | unconditional  | 890 | -0.0101171 [-0.0317588, 0.00920921] | 0.82364 | 1 |
| BTC/USDT:USDT | 5m | Kalman / 1 | EMA  | 103680 | 9.26045e-06 [7.04337e-06, 1.18751e-05] | 1.179e-11 | 7.0621e-08 |
| BTC/USDT:USDT | 5m | Kalman / 1 | HMA  | 103680 | 4.3265e-06 [3.31199e-06, 5.61039e-06] | 6.48e-12 | 3.8822e-08 |
| BTC/USDT:USDT | 15m | Kalman / 1 | EMA  | 34560 | 2.72487e-05 [2.02856e-05, 3.56877e-05] | 5.1832e-10 | 3.1021e-06 |
| BTC/USDT:USDT | 15m | Kalman / 1 | HMA  | 34560 | 1.25153e-05 [9.70589e-06, 1.57553e-05] | 1.672e-13 | 1.002e-09 |
| BTC/USDT:USDT | 1h | Kalman / 1 | EMA  | 8640 | 0.000115967 [7.7308e-05, 0.000165364] | 2.1717e-06 | 0.012991 |
| BTC/USDT:USDT | 1h | Kalman / 1 | HMA  | 8640 | 4.84107e-05 [3.58385e-05, 6.38329e-05] | 7.762e-10 | 4.6448e-06 |
| BTC/USDT:USDT | 4h | Kalman / 1 | EMA  | 2160 | 0.000519991 [0.000286214, 0.000814213] | 0.00022393 | 1 |
| BTC/USDT:USDT | 4h | Kalman / 1 | HMA  | 2160 | 0.000209919 [0.000137566, 0.000302656] | 2.3495e-06 | 0.014053 |
| ETH/USDT:USDT | 5m | Kalman / 1 | EMA  | 103680 | 1.54992e-05 [1.25231e-05, 1.89619e-05] | below precision | below precision |
| ETH/USDT:USDT | 5m | Kalman / 1 | HMA  | 103680 | 7.2168e-06 [5.77414e-06, 8.93782e-06] | 2.7756e-16 | 1.6637e-12 |
| ETH/USDT:USDT | 15m | Kalman / 1 | EMA  | 34560 | 4.52895e-05 [3.62378e-05, 5.54362e-05] | below precision | below precision |
| ETH/USDT:USDT | 15m | Kalman / 1 | HMA  | 34560 | 2.1245e-05 [1.71444e-05, 2.58638e-05] | below precision | below precision |
| ETH/USDT:USDT | 1h | Kalman / 1 | EMA  | 8640 | 0.000181751 [0.000137258, 0.000234171] | 3.1767e-12 | 1.9035e-08 |
| ETH/USDT:USDT | 1h | Kalman / 1 | HMA  | 8640 | 8.20741e-05 [6.59301e-05, 0.000100672] | below precision | below precision |
| ETH/USDT:USDT | 4h | Kalman / 1 | EMA  | 2160 | 0.000741471 [0.000460883, 0.00106771] | 1.8217e-06 | 0.010899 |
| ETH/USDT:USDT | 4h | Kalman / 1 | HMA  | 2160 | 0.000337677 [0.000252309, 0.000439072] | 3.0694e-11 | 1.8376e-07 |

## Historical barriers

Entry is the first open strictly following a decision. One ATR risk with TP1 at the stated multiple. Outcomes expire at 48 bars. Stop wins ties. Hit rate includes conservative ties. Net R excludes ambiguous or funding-incomparable outcomes. Deduct 10 bp fees and 2 bp slippage each side and include signed settlement funding. Intervals use 2,000 moving-block draws over seven-day UTC blocks. Dashes indicate inadequate support. The full artifact includes MAE and MFE distributions in ATR units.

| Contract | Interval | Side | TP1 | n | Hit rate [95%] | Comparable | Net R [95%] | MAE / MFE medians |
| --- | --- | --- | ---: | ---: | --- | ---: | --- | --- |
| BTC/USDT:USDT | 5m | long | 1 | 2113 | 0.4619 [0.4426, 0.4818] | 2079 | -2.1336 [-2.3667, -1.8989] | 3.183 / 2.914 |
| BTC/USDT:USDT | 5m | long | 2 | 2113 | 0.3199 [0.3015, 0.3392] | 2092 | -2.0969 [-2.3270, -1.8697] | 3.183 / 2.914 |
| BTC/USDT:USDT | 5m | short | 1 | 2113 | 0.5315 [0.5123, 0.5506] | 2079 | -1.9901 [-2.2281, -1.7591] | 2.914 / 3.183 |
| BTC/USDT:USDT | 5m | short | 2 | 2113 | 0.3625 [0.3436, 0.3813] | 2090 | -1.9569 [-2.1963, -1.7144] | 2.914 / 3.183 |
| BTC/USDT:USDT | 15m | long | 1 | 703 | 0.4723 [0.4350, 0.5107] | 680 | -1.0778 [-1.2183, -0.9349] | 2.989 / 2.979 |
| BTC/USDT:USDT | 15m | long | 2 | 703 | 0.3442 [0.3050, 0.3864] | 686 | -0.9861 [-1.1424, -0.8245] | 2.989 / 2.979 |
| BTC/USDT:USDT | 15m | short | 1 | 703 | 0.5092 [0.4715, 0.5467] | 680 | -0.9939 [-1.1102, -0.8806] | 2.979 / 2.989 |
| BTC/USDT:USDT | 15m | short | 2 | 703 | 0.3357 [0.2996, 0.3718] | 686 | -0.9891 [-1.1387, -0.8381] | 2.979 / 2.989 |
| BTC/USDT:USDT | 1h | long | 2 | 174 | 0.2874 [0.2222, 0.3554] | 161 | -0.6374 [-0.8389, -0.4266] | 3.771 / 2.924 |
| BTC/USDT:USDT | 1h | short | 2 | 174 | 0.3563 [0.2784, 0.4345] | 162 | -0.3093 [-0.5707, -0.0515] | 2.924 / 3.771 |
| BTC/USDT:USDT | 4h | long | 2 | 80 | 0.2750 [0.1829, 0.3780] | 59 | -0.4424 [-0.7539, -0.1089] | 3.216 / 2.450 |
| BTC/USDT:USDT | 4h | short | 2 | 80 | 0.2750 [0.1757, 0.3691] | 58 | -0.3634 [-0.7205, 0.0282] | 2.450 / 3.216 |
| BTC/USDT:USDT | 1d | long | 2 | 13 | 0.3846 | 0 | — | 3.360 / 2.767 |
| BTC/USDT:USDT | 1d | short | 2 | 13 | 0.3846 | 0 | — | 2.767 / 3.360 |
| ETH/USDT:USDT | 5m | long | 1 | 2113 | 0.4718 [0.4503, 0.4946] | 2076 | -1.5040 [-1.6442, -1.3550] | 3.026 / 2.872 |
| ETH/USDT:USDT | 5m | long | 2 | 2113 | 0.3109 [0.2929, 0.3302] | 2099 | -1.5168 [-1.6573, -1.3676] | 3.026 / 2.872 |
| ETH/USDT:USDT | 5m | short | 1 | 2113 | 0.5177 [0.4950, 0.5390] | 2076 | -1.4071 [-1.5450, -1.2674] | 2.872 / 3.026 |
| ETH/USDT:USDT | 5m | short | 2 | 2113 | 0.3478 [0.3269, 0.3693] | 2090 | -1.4026 [-1.5508, -1.2488] | 2.872 / 3.026 |
| ETH/USDT:USDT | 15m | long | 1 | 703 | 0.4794 [0.4411, 0.5172] | 682 | -0.7893 [-0.8980, -0.6837] | 3.031 / 2.761 |
| ETH/USDT:USDT | 15m | long | 2 | 703 | 0.3442 [0.3042, 0.3860] | 688 | -0.7022 [-0.8424, -0.5563] | 3.031 / 2.761 |
| ETH/USDT:USDT | 15m | short | 1 | 703 | 0.5078 [0.4687, 0.5467] | 682 | -0.7169 [-0.8201, -0.6160] | 2.761 / 3.031 |
| ETH/USDT:USDT | 15m | short | 2 | 703 | 0.3442 [0.3101, 0.3777] | 689 | -0.6768 [-0.7949, -0.5558] | 2.761 / 3.031 |
| ETH/USDT:USDT | 1h | long | 2 | 174 | 0.3046 [0.2412, 0.3642] | 164 | -0.4397 [-0.6251, -0.2618] | 3.365 / 2.771 |
| ETH/USDT:USDT | 1h | short | 2 | 174 | 0.3448 [0.2737, 0.4211] | 163 | -0.2949 [-0.5181, -0.0557] | 2.771 / 3.365 |
| ETH/USDT:USDT | 4h | long | 2 | 80 | 0.3625 [0.2632, 0.4699] | 61 | -0.1543 [-0.5015, 0.2146] | 2.585 / 2.955 |
| ETH/USDT:USDT | 4h | short | 2 | 80 | 0.3000 [0.2025, 0.3976] | 55 | -0.2792 [-0.6148, 0.0607] | 2.955 / 2.585 |
| ETH/USDT:USDT | 1d | long | 2 | 13 | 0.3846 | 0 | — | 3.241 / 2.038 |
| ETH/USDT:USDT | 1d | short | 2 | 13 | 0.3846 | 0 | — | 2.038 / 3.241 |
| XAU/USDT:USDT | 5m | long | 1 | 2026 | 0.4842 [0.4627, 0.5062] | 1768 | -9.8033 [-12.9981, -7.4515] | 3.437 / 3.048 |
| XAU/USDT:USDT | 5m | long | 2 | 2026 | 0.3292 [0.3095, 0.3488] | 1783 | -9.7658 [-12.9343, -7.4245] | 3.437 / 3.048 |
| XAU/USDT:USDT | 5m | short | 1 | 2026 | 0.4985 [0.4761, 0.5212] | 1768 | -9.7943 [-13.0033, -7.4465] | 3.048 / 3.437 |
| XAU/USDT:USDT | 5m | short | 2 | 2026 | 0.3475 [0.3250, 0.3714] | 1774 | -9.8557 [-13.0279, -7.5080] | 3.048 / 3.437 |
| XAU/USDT:USDT | 15m | long | 1 | 612 | 0.4820 [0.4430, 0.5253] | 507 | -3.8800 [-4.6428, -3.1844] | 3.395 / 2.882 |
| XAU/USDT:USDT | 15m | long | 2 | 612 | 0.3170 [0.2855, 0.3508] | 515 | -3.8015 [-4.5465, -3.1379] | 3.395 / 2.882 |
| XAU/USDT:USDT | 15m | short | 1 | 612 | 0.4804 [0.4403, 0.5188] | 507 | -3.8216 [-4.5518, -3.1684] | 2.882 / 3.395 |
| XAU/USDT:USDT | 15m | short | 2 | 612 | 0.3268 [0.2921, 0.3588] | 512 | -3.8058 [-4.5278, -3.1519] | 2.882 / 3.395 |
| XAU/USDT:USDT | 1h | long | 2 | 151 | 0.3576 [0.2789, 0.4416] | 104 | -0.8665 [-1.1590, -0.5538] | 4.045 / 2.851 |
| XAU/USDT:USDT | 1h | short | 2 | 151 | 0.2848 [0.2105, 0.3600] | 101 | -1.1327 [-1.3903, -0.8791] | 2.851 / 4.045 |
| XAU/USDT:USDT | 4h | long | 2 | 40 | 0.1750 [0.0681, 0.2942] | 4 | — | 4.156 / 2.131 |
| XAU/USDT:USDT | 4h | short | 2 | 40 | 0.5250 [0.3721, 0.6842] | 2 | — | 2.131 / 4.156 |
| XAU/USDT:USDT | 1d | long | 2 | 6 | 0.3333 | 0 | — | 6.206 / 1.628 |
| XAU/USDT:USDT | 1d | short | 2 | 6 | 0.5000 | 0 | — | 1.628 / 6.206 |
| XAG/USDT:USDT | 5m | long | 1 | 1984 | 0.4965 [0.4738, 0.5197] | 1595 | -3.0047 [-3.3094, -2.6980] | 2.907 / 2.696 |
| XAG/USDT:USDT | 5m | long | 2 | 1984 | 0.3241 [0.3041, 0.3448] | 1604 | -3.0090 [-3.3113, -2.6985] | 2.907 / 2.696 |
| XAG/USDT:USDT | 5m | short | 1 | 1984 | 0.4819 [0.4599, 0.5035] | 1595 | -3.0376 [-3.3419, -2.7333] | 2.696 / 2.907 |
| XAG/USDT:USDT | 5m | short | 2 | 1984 | 0.3246 [0.3027, 0.3455] | 1604 | -3.0071 [-3.3037, -2.7060] | 2.696 / 2.907 |
| XAG/USDT:USDT | 15m | long | 1 | 659 | 0.4674 [0.4268, 0.5107] | 505 | -1.6876 [-1.9254, -1.4511] | 3.053 / 2.893 |
| XAG/USDT:USDT | 15m | long | 2 | 659 | 0.3111 [0.2737, 0.3464] | 507 | -1.7026 [-1.9415, -1.4723] | 3.053 / 2.893 |
| XAG/USDT:USDT | 15m | short | 1 | 659 | 0.4780 [0.4361, 0.5184] | 505 | -1.6629 [-1.9109, -1.4443] | 2.893 / 3.053 |
| XAG/USDT:USDT | 15m | short | 2 | 659 | 0.3232 [0.2892, 0.3588] | 512 | -1.6433 [-1.9028, -1.4120] | 2.893 / 3.053 |
| XAG/USDT:USDT | 1h | long | 2 | 163 | 0.3497 [0.2767, 0.4226] | 108 | -0.5732 [-0.8229, -0.3087] | 4.034 / 3.542 |
| XAG/USDT:USDT | 1h | short | 2 | 163 | 0.3129 [0.2405, 0.3875] | 106 | -0.3877 [-0.6705, -0.0808] | 3.542 / 4.034 |
| XAG/USDT:USDT | 4h | long | 2 | 39 | 0.3077 [0.1667, 0.4653] | 1 | — | 4.842 / 2.225 |
| XAG/USDT:USDT | 4h | short | 2 | 39 | 0.3846 [0.2353, 0.5501] | 2 | — | 2.225 / 4.842 |
| XAG/USDT:USDT | 1d | long | 2 | 6 | 0.1667 | 0 | — | 2.891 / 2.736 |
| XAG/USDT:USDT | 1d | short | 2 | 6 | 0.3333 | 0 | — | 2.736 / 2.891 |

## Interpretation

OLS, ridge, ARIMA and VAR lost to zero and mean forecasts in the [prior study](MODEL-COMPARISONS.md). They are retired. [Previous report](MODEL-REPORT-PHASE23.md).

Of 191 new attempts, 16 produced forecast comparisons and 56 produced descriptive barrier summaries. Seven Kalman forecasts cleared the numerical checks (BTC 5m, 15m and 1h, plus ETH through 4h). BTC 4h missed a gate. No matching registered paired strategy replay establishes a net benefit. All remain disabled.

No forecaster displaced EWMA. The 679-day verified daily tail is shorter than the GARCH, GJR and HMM fit plus embargo and scoring windows. The broader PCA study was screened out before peer acquisition because the required metals history alone is too short. The crypto ratio failed its half-life gate. No classifier met support for timestamped OI and funding in all three blocks. Rearrangement removed raw crossings, but both excursion models still failed secondary checks on both crypto 5m series.

**No demonstrated improvement in expected net R after costs.** Of 56 barrier summaries, 44 had comparable net intervals. All 44 means and lower bounds were negative. The other 12 lack interval support. Only 20 of the 56 had complete historical blocks and minimum counts. These are descriptive estimates, including partial histories, with no forward confirmation. EWMA is a baseline, not an enabled challenger.
