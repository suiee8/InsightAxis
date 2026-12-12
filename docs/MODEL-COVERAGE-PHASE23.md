# Phase 23 public archive coverage

Exclusive cutoff 2026-12-12 UTC. Input manifest SHA-256 `f6876aa12f636f47df41d3ff668ddcc7726d17b33fbf2ad0783699412cac07c9`. Binance USD-M perpetuals, 10 bp fee and 2 bp slippage per side for later simulation. No strategy returns are estimated here.

Excluded [2025-03-01, 2026-11-01) before retrieval for every source. 2019 onward for crypto and November 2026 onward for metals. No A1 spot exclusions were opened. No cross-product substitution.

Days count requested eligible calendar days. The interval columns count usable candles. Checks count matching native coarse archives. F and M count verified funding events and 5m metrics rows. F− and M− count excluded monthly and daily archives. Funding for the incomplete final month is unavailable in this monthly feed. Off counts 5m opens during underlying off-hours on metals only.

| Perp | Year | Days | 5m | 15m | 1h | 4h | 1d | Checks | F | F− | M | M− | Off |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BTCUSDT | 2019 | 365 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 0 | 365 | — |
| BTCUSDT | 2020 | 366 | 105408 | 35136 | 8784 | 2196 | 366 | 48 | 1098 | 0 | 0 | 366 | — |
| BTCUSDT | 2021 | 365 | 105120 | 35040 | 8760 | 2190 | 365 | 48 | 1095 | 0 | 51840 | 185 | — |
| BTCUSDT | 2022 | 365 | 105120 | 29184 | 7296 | 1824 | 304 | 40 | 1095 | 0 | 12672 | 321 | — |
| BTCUSDT | 2023 | 365 | 105120 | 32160 | 8040 | 2010 | 304 | 43 | 1095 | 0 | 102816 | 8 | — |
| BTCUSDT | 2024 | 366 | 105408 | 32160 | 8040 | 2010 | 366 | 45 | 1098 | 0 | 17856 | 304 | — |
| BTCUSDT | 2025 | 59 | 16992 | 2688 | 672 | 168 | 28 | 4 | 177 | 0 | 0 | 59 | — |
| BTCUSDT | 2026 | 41 | 11808 | 3936 | 984 | 246 | 41 | 48 | 90 | 0 | 0 | 41 | — |
| ETHUSDT | 2019 | 365 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 0 | 365 | — |
| ETHUSDT | 2020 | 366 | 105408 | 35136 | 8784 | 2196 | 366 | 48 | 1098 | 0 | 0 | 366 | — |
| ETHUSDT | 2021 | 365 | 105120 | 32352 | 7344 | 1836 | 306 | 41 | 1095 | 0 | 7200 | 340 | — |
| ETHUSDT | 2022 | 365 | 105120 | 26208 | 7296 | 1824 | 304 | 39 | 1095 | 0 | 12672 | 321 | — |
| ETHUSDT | 2023 | 365 | 105120 | 32160 | 8040 | 2010 | 304 | 43 | 1095 | 0 | 102816 | 8 | — |
| ETHUSDT | 2024 | 366 | 105408 | 32160 | 8040 | 2010 | 366 | 45 | 1098 | 0 | 17856 | 304 | — |
| ETHUSDT | 2025 | 59 | 16992 | 2688 | 672 | 168 | 28 | 4 | 177 | 0 | 0 | 59 | — |
| ETHUSDT | 2026 | 41 | 11808 | 3936 | 984 | 246 | 41 | 48 | 90 | 0 | 0 | 41 | — |
| XAGUSDT | 2026 | 41 | 11808 | 3936 | 984 | 246 | 41 | 48 | 180 | 0 | 0 | 41 | 3624 |
| XAUUSDT | 2026 | 41 | 11808 | 3936 | 984 | 246 | 41 | 48 | 180 | 0 | 0 | 41 | 3624 |

## Funding cross-check

- comparable · 36 monthly archives
- missing_marks · 92 monthly archives

## Archive exceptions

- 15m http_404 · 24 partitions
- 15m native mismatch · 12 partitions
- 1d http_404 · 24 partitions
- 1d native mismatch · 12 partitions
- 1h http_404 · 24 partitions
- 1h native mismatch · 12 partitions
- 4h http_404 · 24 partitions
- 4h native mismatch · 12 partitions
- 5m http_404 · 24 partitions
- fundingRate http_404 · 24 partitions
- metrics flagged duplicate_timestamps · 233 partitions
- metrics flagged duplicate_timestamps,metrics_alignment,missing_partition_edges · 1 partitions
- metrics flagged duplicate_timestamps,missing_intervals · 21 partitions
- metrics flagged duplicate_timestamps,missing_intervals,missing_metric_values · 3 partitions
- metrics flagged duplicate_timestamps,missing_intervals,missing_partition_edges · 1 partitions
- metrics flagged duplicate_timestamps,missing_metric_values · 4 partitions
- metrics flagged missing_intervals · 46 partitions
- metrics flagged missing_intervals,missing_metric_values · 2 partitions
- metrics flagged missing_intervals,timestamp_reversals · 2 partitions
- metrics flagged missing_metric_values · 660 partitions
- metrics flagged missing_metric_values,timestamp_reversals · 10 partitions
- metrics flagged missing_partition_edges · 2 partitions
- metrics flagged timestamp_reversals · 876 partitions
- metrics http_404 · 1674 partitions

Calendar `dukascopy-us-holiday-2026-12-12-v1`. [Source policy, reproducibility and limitations](MODEL-SOURCES.md).
Each accepted coarse candle uses complete 5m parents. A native mismatch excludes that interval for the whole partition. Raw flags and dates remain in local receipts. Unpublished observations, missing mark prices and unresolved funding cannot qualify for replay.
