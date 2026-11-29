# Phase 10.3 train and validation results

**Historical status: run on invalid data, not evidence.** The original snapshot omitted 84 expected SPOT 1h receipts. The approved A1 rerun exactly reproduced the historical train/validation payloads for all 21 configurations; see the [A1 rerun](phase-10-recovery.md#phase-10-a1-rerun) for the full comparison and limits.

The run reported results for all 21 registered configurations, with B0–B3 first. It used code commit `e40364731c987648ccef66851422862d39cb8ed4` and pre-holdout input SHA-256 `2396fc49cafe9c800950b726832dc7db7bd216833ced92f50b9d37b0ded180c9`. The [protocol](../EVIDENCE-PROTOCOL.md) specifies seed `104729`, a fee of 10 bp and adverse slippage of 2 bp per side, plus historical funding for perpetuals.

The train Sharpe selected `B1-EMA-4h` as the B1 reference. The B0 reference was `B0-1d`. Candidate for approval `null`. Final holdout `sealed`.

| Variant | Fingerprint | Split | Trades | Net return % | Mean R (95% CI) | MDE R | Win % (95% CI) | Profit factor | MDD % | Annualised volatility % | Sharpe | DSR | Family PBO | vs B0 bps/day (95% CI) | vs B1 bps/day (95% CI) |
| --- | --- | --- | ---: | ---: | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| B0-1d | 5371465db8e18030 | train | 14 | 138.815 | 1.390 — | — | 100.000 [78.469, 100.000] | no losses | 31.627 | 55.754 | 1.240 | 0.039 | — | — | — |
| B0-1d | 5371465db8e18030 | validation | 14 | 35.862 | 0.359 — | — | 57.143 [32.591, 78.619] | 4.898 | 34.036 | 65.940 | 0.899 | 0.201 | — | [0.000, 0.000] | [-22.570, 53.937] |
| B1-DON-4h | b90ec643560c0c3c | train | 684 | 20.025 | 0.343 [-0.015, 0.779] | 0.577 | 34.211 [30.752, 37.845] | 1.823 | 4.226 | 6.910 | 1.658 | 0.087 | 0.429 | — | — |
| B1-DON-4h | b90ec643560c0c3c | validation | 352 | 3.858 | 0.165 [-0.143, 0.518] | 0.473 | 38.068 [33.150, 43.244] | 1.392 | 2.697 | 4.882 | 0.977 | 0.217 | 0.429 | [-52.181, 22.712] | [-0.773, 2.246] |
| B1-DON-1d | 358bf8a3bb2294ce | train | 125 | 14.481 | 0.671 [0.052, 1.350] | 0.926 | 44.800 [36.367, 53.543] | 2.635 | 4.645 | 7.545 | 1.139 | 0.032 | 0.429 | — | — |
| B1-DON-1d | 358bf8a3bb2294ce | validation | 79 | 2.883 | 0.160 [-0.606, 1.241] | 1.402 | 26.582 [18.093, 37.243] | 1.445 | 5.905 | 7.270 | 0.517 | 0.125 | 0.429 | [-52.590, 20.136] | [-3.788, 5.008] |
| B1-EMA-4h | b5355e12e81f3f77 | train | 473 | 14.678 | 0.331 [-0.086, 0.865] | 0.684 | 28.330 [24.456, 32.553] | 1.937 | 2.981 | 4.989 | 1.712 | 0.091 | 0.429 | — | — |
| B1-EMA-4h | b5355e12e81f3f77 | validation | 239 | 1.954 | 0.135 [-0.191, 0.484] | 0.472 | 36.402 [30.561, 42.672] | 1.307 | 2.345 | 3.568 | 0.684 | 0.145 | 0.429 | [-53.937, 22.570] | [0.000, 0.000] |
| B1-EMA-1d | fe419a66f12ad309 | train | 77 | 10.270 | 0.735 [-0.076, 1.763] | 1.317 | 32.468 [23.059, 43.542] | 3.612 | 3.691 | 5.601 | 1.101 | 0.026 | 0.429 | — | — |
| B1-EMA-1d | fe419a66f12ad309 | validation | 43 | 2.758 | 0.351 [-0.626, 1.898] | 1.983 | 16.279 [8.117, 29.972] | 1.789 | 3.339 | 5.000 | 0.694 | 0.163 | 0.429 | [-53.872, 21.455] | [-2.944, 3.870] |
| B2-EW-1d | f814d602306551e4 | train | 255 | 304.760 | 0.260 [0.075, 0.522] | 0.347 | 62.353 [56.264, 68.075] | 3.774 | 34.905 | 68.210 | 1.600 | 0.091 | 0.914 | — | — |
| B2-EW-1d | f814d602306551e4 | validation | 126 | 70.434 | 0.221 [-0.004, 0.466] | 0.348 | 57.143 [48.417, 65.446] | 1.934 | 37.088 | 70.988 | 1.274 | 0.307 | 0.914 | [-8.300, 25.437] | [-20.683, 70.550] |
| B2-IV-1d | 75c3e82e15c4c671 | train | 255 | 272.113 | 0.226 [0.071, 0.416] | 0.252 | 62.353 [56.264, 68.075] | 3.161 | 32.924 | 65.353 | 1.562 | 0.084 | 0.914 | — | — |
| B2-IV-1d | 75c3e82e15c4c671 | validation | 126 | 69.992 | 0.200 [-0.003, 0.426] | 0.317 | 55.556 [46.843, 63.940] | 1.756 | 38.312 | 67.975 | 1.296 | 0.314 | 0.914 | [-11.546, 27.181] | [-18.234, 66.837] |
| B3-4h | b048b510949e6bf8 | train | 3533 | -51.525 | -0.218 [-0.307, -0.133] | 0.125 | 35.551 [33.989, 37.144] | 0.792 | 53.148 | 17.969 | -2.385 | 0.000 | 0.000 | — | — |
| B3-4h | b048b510949e6bf8 | validation | 1677 | -22.020 | -0.097 [-0.222, 0.029] | 0.177 | 38.640 [36.338, 40.994] | 0.875 | 24.609 | 23.306 | -1.195 | 0.004 | 0.000 | [-58.679, 10.609] | [-20.622, 4.957] |
| B3-1d | cc56ed669f9c4047 | train | 587 | 2.871 | 0.034 [-0.174, 0.240] | 0.308 | 37.308 [33.490, 41.291] | 1.020 | 24.930 | 23.693 | 0.192 | 0.001 | 0.000 | — | — |
| B3-1d | cc56ed669f9c4047 | validation | 344 | -12.877 | -0.137 [-0.370, 0.091] | 0.341 | 34.302 [29.484, 39.467] | 0.843 | 21.425 | 21.120 | -0.696 | 0.011 | 0.000 | [-53.393, 11.506] | [-16.036, 7.542] |
| H1-4h | 422986f62e8a057e | train | 2928 | -46.039 | -0.195 [-0.287, -0.113] | 0.124 | 36.168 [34.447, 37.925] | 0.810 | 48.059 | 17.437 | -2.086 | 0.000 | 0.000 | — | — |
| H1-4h | 422986f62e8a057e | validation | 1504 | -19.933 | -0.077 [-0.212, 0.050] | 0.184 | 38.963 [36.529, 41.453] | 0.884 | 23.924 | 23.055 | -1.070 | 0.005 | 0.000 | [-57.501, 11.368] | [-19.660, 5.601] |
| H1-1d | ef2d6edc54b64fc0 | train | 587 | 2.871 | 0.034 [-0.174, 0.240] | 0.308 | 37.308 [33.490, 41.291] | 1.020 | 24.930 | 23.693 | 0.192 | 0.001 | 0.000 | — | — |
| H1-1d | ef2d6edc54b64fc0 | validation | 342 | -12.723 | -0.130 [-0.365, 0.098] | 0.343 | 34.503 [29.662, 39.688] | 0.845 | 21.265 | 21.104 | -0.687 | 0.012 | 0.000 | [-53.314, 11.584] | [-15.965, 7.553] |
| H2-4h | fc9718578cc2b61b | train | 1710 | -21.592 | -0.068 [-0.176, 0.036] | 0.150 | 43.041 [40.712, 45.401] | 0.893 | 26.377 | 14.641 | -0.948 | 0.000 | 0.000 | — | — |
| H2-4h | fc9718578cc2b61b | validation | 830 | -21.158 | -0.105 [-0.239, 0.030] | 0.192 | 41.687 [38.378, 45.072] | 0.825 | 22.691 | 19.112 | -1.432 | 0.002 | 0.000 | [-58.971, 11.669] | [-17.973, 1.711] |
| H2-1d | b0ed44dcead518ea | train | 259 | 11.649 | 0.072 [-0.150, 0.287] | 0.315 | 45.946 [39.980, 52.030] | 1.135 | 20.012 | 19.446 | 0.445 | 0.003 | 0.000 | — | — |
| H2-1d | b0ed44dcead518ea | validation | 143 | -15.657 | -0.180 [-0.444, 0.067] | 0.365 | 37.063 [29.582, 45.220] | 0.706 | 16.444 | 15.819 | -1.244 | 0.003 | 0.000 | [-55.963, 10.611] | [-14.743, 2.663] |
| H3-4h | 2017e7d1ae3260a5 | train | 2511 | -37.413 | -0.204 [-0.305, -0.105] | 0.146 | 35.643 [33.793, 37.537] | 0.826 | 40.153 | 16.785 | -1.631 | 0.000 | 0.000 | — | — |
| H3-4h | 2017e7d1ae3260a5 | validation | 1191 | -13.186 | -0.105 [-0.246, 0.028] | 0.196 | 38.959 [36.229, 41.760] | 0.902 | 19.124 | 19.633 | -0.787 | 0.010 | 0.000 | [-56.653, 15.567] | [-15.853, 6.918] |
| H3-1d | 650d0faa99fb3c44 | train | 458 | -10.260 | -0.094 [-0.265, 0.083] | 0.244 | 34.716 [30.500, 39.187] | 0.907 | 24.068 | 22.311 | -0.186 | 0.000 | 0.000 | — | — |
| H3-1d | 650d0faa99fb3c44 | validation | 268 | -14.659 | -0.162 [-0.409, 0.068] | 0.338 | 33.209 [27.843, 39.050] | 0.794 | 18.480 | 19.296 | -0.913 | 0.007 | 0.000 | [-55.179, 11.594] | [-16.016, 5.735] |
| H4-4h | f1b61a8a9b41bd22 | train | 2000 | -28.805 | -0.177 [-0.276, -0.084] | 0.137 | 36.200 [34.122, 38.331] | 0.843 | 31.295 | 13.684 | -1.457 | 0.000 | 0.000 | — | — |
| H4-4h | f1b61a8a9b41bd22 | validation | 885 | -16.080 | -0.091 [-0.269, 0.082] | 0.254 | 39.096 [35.935, 42.351] | 0.854 | 18.745 | 16.766 | -1.201 | 0.004 | 0.000 | [-59.425, 15.406] | [-15.385, 3.781] |
| H4-1d | 2eb79bc6c1e8bbe9 | train | 374 | 4.201 | 0.009 [-0.221, 0.234] | 0.324 | 37.166 [32.422, 42.171] | 1.046 | 24.643 | 18.716 | 0.228 | 0.001 | 0.000 | — | — |
| H4-1d | 2eb79bc6c1e8bbe9 | validation | 168 | 3.151 | -0.050 [-0.352, 0.210] | 0.410 | 36.905 [29.977, 44.418] | 1.068 | 9.886 | 15.243 | 0.326 | 0.087 | 0.000 | [-50.397, 19.311] | [-7.450, 10.214] |
| H5-4h | b1fda1b69a3f4c73 | train | 3533 | -51.525 | -0.218 [-0.307, -0.133] | 0.125 | 35.551 [33.989, 37.144] | 0.792 | 53.148 | 17.969 | -2.385 | 0.000 | 0.000 | — | — |
| H5-4h | b1fda1b69a3f4c73 | validation | 1677 | -22.020 | -0.097 [-0.222, 0.029] | 0.177 | 38.640 [36.338, 40.994] | 0.875 | 24.609 | 23.306 | -1.195 | 0.004 | 0.000 | [-58.679, 10.609] | [-20.622, 4.957] |
| H5-1d | 1ec9b63e94670859 | train | 587 | 2.871 | 0.034 [-0.174, 0.240] | 0.308 | 37.308 [33.490, 41.291] | 1.020 | 24.930 | 23.693 | 0.192 | 0.001 | 0.000 | — | — |
| H5-1d | 1ec9b63e94670859 | validation | 344 | -12.877 | -0.137 [-0.370, 0.091] | 0.341 | 34.302 [29.484, 39.467] | 0.843 | 21.425 | 21.120 | -0.696 | 0.011 | 0.000 | [-53.393, 11.506] | [-16.036, 7.542] |
| H6-4h | b81ecd0a77cca3e6 | train | 2241 | -29.338 | -0.068 [-0.283, 0.166] | 0.324 | 23.249 [21.546, 25.042] | 0.846 | 35.029 | 22.851 | -0.820 | 0.000 | 0.000 | — | — |
| H6-4h | b81ecd0a77cca3e6 | validation | 1058 | 2.358 | 0.066 [-0.186, 0.354] | 0.377 | 26.181 [23.622, 28.913] | 1.019 | 18.113 | 31.355 | 0.244 | 0.074 | 0.000 | [-44.706, 16.313] | [-13.528, 18.183] |
| H6-1d | d6c6dedbeaf3734d | train | 418 | 35.336 | 0.401 [-0.128, 1.075] | 0.880 | 25.120 [21.201, 29.491] | 1.323 | 22.072 | 30.293 | 0.766 | 0.009 | 0.000 | — | — |
| H6-1d | d6c6dedbeaf3734d | validation | 228 | 10.334 | 0.591 [-0.522, 2.314] | 2.202 | 21.930 [17.049, 27.741] | 1.177 | 20.327 | 30.370 | 0.549 | 0.124 | 0.000 | [-41.576, 15.535] | [-15.850, 25.275] |

MDE is the minimum detectable mean R. B0 opens all 14 trades on one day per split, leaving its trade-level mean-R interval and MDE undefined. The paired benchmark intervals use daily portfolio returns. B2 is spot-only and holds three assets at a time. Mean R uses entry notional for B0 and B2 and initial stop risk for stopped strategies, as defined in the protocol. Profit factor uses net realized P&L in portfolio currency. Annualised volatility is the sample standard deviation of daily nominal returns multiplied by √365; average market exposure was not recorded.

## Validation decision

No benchmark or engine variant demonstrated after-cost outperformance of either reference. Every reported paired 95% interval against a distinct reference includes zero, and every available validation mean-R interval includes zero. The nomination rule requires a strictly positive paired lower bound against both references.

The two B2 variants exceeded both references on realized net return. `B2-EW-1d` returned 70.434% and `B2-IV-1d` returned 69.992%, against 35.862% for B0 and 1.954% for the B1 reference. `B2-IV-1d` had the highest validation DSR, 0.314. The best engine variant by validation net return was `H6-1d` at 10.334%, with DSR 0.124 and paired intervals of [−41.576, 15.535] against B0 and [−15.850, 25.275] against B1, in basis points per day.

Train CSCV PBO was 30/70 (42.86%) for B1, 64/70 (91.43%) for B2, 0/70 (0%) for the engine family, and 2/70 (2.86%) jointly excluding B0. Each set had zero undefined splits. The frozen daily Sharpe variance for DSR was `0.0037455422982089425`, with `21` valid trials. All configurations remain **Unvalidated**.

The train window (1 October 2022–16 May 2024) and validation window (17 May 2024–9 March 2025) were both net-bull by full-window BTC close return: +237.81% and +20.46%, respectively. Neither includes a sustained bear market; the protocol's rolling 60-day BTC regime still varies within each window. Validation lasted 297 days, under one year, so its Sharpe estimates are highly uncertain. The fixed long-listed universe creates survivorship bias for B0 and B2. H5 removed zero trades on 4h and 1d and exactly matched B3 on these splits, so it is a behavioral no-op here. H1-1d removed zero train trades and two validation trades, making it nearly a no-op; both remain in the declared 21-trial count.

## Verification and provenance

The approved A1 rerun exactly reproduced the historical train and validation per-trial metrics, daily nominal returns, purged-train returns, and aggregate selection results for all 21 configurations. It did not produce or reproduce holdout results, recreate the original Windows execution environment, or recover the original raw ZIP set or original strategy-run access log. The [recovery report](phase-10-recovery.md#phase-10-a1-rerun) records the exact comparison and provenance. A separate earlier cloud preflight stopped before any trial because the archive was empty after an HTTP 403.

The verification ledger in [PROGRESS.md](../../PROGRESS.md) records fixture coverage and suite status. The initial recovery did not repeat the development backtest; the later A1 rerun is documented in the recovery report. The final holdout is sealed and there is no configuration nominated for approval.

### Review of the full-window import

The [later full-window format-2 import](phase-10-data.md#full-window-windows-import) was rejected at `spot:BTCUSDT 1h klines 2021-12-01: misaligned_bar` by the pre-A1 archive-only read-only preflight, before any trial. That finding describes only the unamended audit; it did not reproduce or validate the supplied results and is not the current A1 rerun status. Separately, the recovered original format-1 snapshot contains zero spot 1h receipts despite 84 expected. The old preflight checked only receipts that existed, so the original run could pass without those series; the new completeness check rejects that omission. The 61 missing ETHUSDT futures metrics partitions are outside the benchmark inputs. These findings do not alter the frozen protocol or justify modifying source candles.

The unamended runner checked hourly spot receipts even though the strategies read separately imported 4h and 1d series. The approved A1 amendment froze exactly four defective SPOT 1h monthly partitions out of the receipt-completeness scope; no registered strategy consumes those partitions. The A1 fail-closed preflight passed, and the same 21 configurations were rerun once. Their train and validation outputs match the historical outputs exactly, but the latter remain **run on invalid data, not evidence**. All 21 configurations remain Unvalidated. There is no nomination and the final holdout is sealed.

Future run artifacts must persist both trade counts and average market exposure. Trade counts are present in this report; average exposure was not recorded for this run.

Git history confirms that `2664a5938b47` registered the 21 configurations. Runner commit `19f3d36dcbd1` populated the fingerprint column and added the explicit rule for intervals with fewer than two occupied entry days. The fingerprints were regenerated at `e40364731c98` after the offline import change. The results commit `2ccf6279ffe5` preserved both files. The [evidence recovery report](phase-10-recovery.md) records the recomputed hashes, recovered run artifacts and independent source checks. Original raw ZIPs and the original strategy-run access log remain unavailable.
