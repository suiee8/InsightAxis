# Four-asset calibration results

**No candidate advanced to forward paper review. Edge status remains Unvalidated.**

The fixed filter improved BTC’s point estimate at 2× costs, from −2.79% to +1.06%, and reduced maximum drawdown from 4.20% to 0.56%. It completed nine trades and the confidence interval crossed zero. ETH remained negative and completed five trades. Neither market reached the required 30 challenger trades or cleared the paired interval criterion. The existing engine remains active. [Registered protocol](FOUR-ASSET-CALIBRATION-PROTOCOL.md)

## Out-of-sample results

The three calendar folds cover 2022 through 2024. Each cell lists net return, maximum drawdown, annualized Sharpe and closed trades in that order. The last column is the paired 95% interval for improvement in average daily log return in basis points. Buy-and-hold is a full-notional reference. The engine sleeves size each trade to at most 0.25% of equity at its planned stop.

| Market | Cost | Frozen engine | Calibration filter | Buy-and-hold | Improvement interval, bp/day |
| --- | ---: | --- | --- | --- | ---: |
| BTCUSDT | 1× | -1.38% / 3.26% / -0.26 / 85 | +1.41% / 0.58% / 0.83 / 9 | +101.03% / 66.93% / 0.70 / 3 | -0.264 to +0.766 |
| BTCUSDT | 2× | -2.79% / 4.20% / -0.57 / 85 | +1.06% / 0.56% / 0.73 / 9 | +99.58% / 66.93% / 0.70 / 3 | -0.117 to +0.827 |
| BTCUSDT | 3× | -3.97% / 5.13% / -0.87 / 85 | +0.79% / 0.55% / 0.61 / 9 | +98.15% / 66.93% / 0.69 / 3 | +0.005 to +0.885 |
| ETHUSDT | 1× | +0.45% / 4.14% / 0.08 / 73 | -0.73% / 1.04% / -0.60 / 5 | -9.86% / 74.01% / 0.29 / 3 | -0.749 to +0.471 |
| ETHUSDT | 2× | -0.92% / 4.63% / -0.15 / 73 | -0.79% / 1.01% / -0.68 / 5 | -10.50% / 74.01% / 0.29 / 3 | -0.561 to +0.538 |
| ETHUSDT | 3× | -2.06% / 5.04% / -0.38 / 73 | -0.83% / 1.00% / -0.75 / 5 | -11.15% / 74.01% / 0.28 / 3 | -0.408 to +0.601 |

At 2× costs, both drawdown and terminal return improved for both markets. The intervals include zero and samples are sparse. The BTC 3× interval marginally excludes zero, but 3× was a diagnostic and the trade minimum still fails. In 2024 neither market had a plan with a fitted probability of at least 55%. Brier scores use eligible plans with observed labels. Lower is better.

| Market | Year | Training labels | Eligible plans | Passed filter | Labeled plans | Filter Brier | Training base-rate Brier | Baseline return at 2× | Filter return at 2× |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BTCUSDT | 2022 | 486 | 43 | 12 | 43 | 0.257 | 0.231 | -1.25% | +0.26% |
| BTCUSDT | 2023 | 559 | 47 | 4 | 47 | 0.247 | 0.245 | +0.16% | +0.80% |
| BTCUSDT | 2024 | 685 | 86 | 0 | 86 | 0.240 | 0.240 | -1.71% | +0.00% |
| ETHUSDT | 2022 | 486 | 30 | 1 | 30 | 0.272 | 0.238 | +0.78% | -0.25% |
| ETHUSDT | 2023 | 559 | 83 | 5 | 79 | 0.254 | 0.232 | -0.56% | -0.54% |
| ETHUSDT | 2024 | 685 | 57 | 0 | 57 | 0.246 | 0.249 | -1.13% | +0.00% |

## Gold and silver coverage

Binance gold and silver perpetuals each supplied 36 verified daily candles from 1 November through 6 December 2026 UTC, after the excluded calendar. Neither met the 120-bar warm-up. No realized funding, trading return, or calibration result was estimated for those contracts.

The pinned Dukascopy importer returned 2,613 paired bid and ask timestamps for each spot metal. These are source observations. A matching historical financing schedule and tradeable session calendar were not verified, so there was no spot-metal P&L and no transfer claim. The current fee assumptions model crypto spot friction. Live fills can differ. [Dukascopy export](https://www.dukascopy.com/api/data/get/historical-data-export)

| Binance market | Publisher checksum receipts | Verified daily candles | Normalized SHA-256 |
| --- | ---: | ---: | --- |
| BTCUSDT | 86 | 2616 | `88042da78cd47f6544b499e5558d0f60cd4fa1736c6e3ab698461ec2dc59bd65` |
| ETHUSDT | 86 | 2616 | `fca7d5a9db629f7490a63c8cca35bcb32e885a0f7fa57ede67d8acf12a64bb97` |
| XAUUSDT | 7 | 36 | `bc215002f63ebe3b9c2fa2c4e2f220850f4b094ee04dc2d2efb35c54b086be62` |
| XAGUSDT | 7 | 36 | `a08639e821fd3e60351ced1992005662745507c83eccdb8e68a4464ecbd5dd3a` |

The frozen baseline decision fingerprint is `31d9c93011551bf2`. The Phase 14 holdout and its inputs were excluded. Training used only labels that ended before the evaluation fold. No threshold, feature or fold was changed after evaluation.

## Reproduce from the repository root

```powershell
npm ci
uv sync --locked --project apps/api
uv run --locked --project apps/api python scripts/research/calibration_data.py
npm exec --yes --package=tsx@4.21.0 -- tsx scripts/research/calibration_decisions.ts BTCUSDT
npm exec --yes --package=tsx@4.21.0 -- tsx scripts/research/calibration_decisions.ts ETHUSDT
uv run --locked --project apps/api python scripts/research/calibration.py
uv run --locked --project apps/api pytest scripts/research/test_calibration.py -q
```

Raw archives, checksum receipts, and decisions stay in the ignored `data/four-asset-calibration/` directory. The repository contains the protocol, runner, and aggregate results. [Aggregate results JSON](research/four-asset-calibration-results.json)
