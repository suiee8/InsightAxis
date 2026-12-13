# Alternate perpetual sources · 13 December 2026

The [registered replay](INTERVAL-RECOVERY.md) reproduced its results. Eight recent combinations scored and four additional combinations scored in the early era. All 20 browser selections returned No trade across 56 candidate previews. Registration remained at 229. No replacement observations entered the replay.

## Contract coverage

The [Binance contract directory](https://fapi.binance.com/fapi/v1/exchangeInfo) and [Tardis dataset catalog](https://api.tardis.dev/v1/exchanges/binance-futures) give the following UTC dates. Onboarding and vendor coverage describe metadata only. Neither proves a complete trading day.

| Contract | Binance onboard date | Tardis coverage starts |
| --- | --- | --- |
| BTCUSDT | 2019-09-08 | 2019-11-17 |
| ETHUSDT | 2019-11-27 | 2019-11-27 |
| XAUUSDT | 2025-12-11 | 2025-12-11 |
| XAGUSDT | 2026-01-07 | 2026-01-07 |

Both metals onboarded inside the excluded period. Even including the separately staged December 12 session, only 1,008 hourly, 252 four-hour and 42 daily bars could exist per metal after October 31. The minimum is 1,049. Tardis lists trades and book data. Its [coverage notes](https://docs.tardis.dev/historical-data-details/binance-futures) also flag early collection problems. Only its metadata was checked. Reconstructed trades cannot establish native candle agreement.

## Crypto daily discrepancies

Run `scripts/research/alternate_days.py` with the API environment and research modules on PYTHONPATH after the interval inventory. It examines complete five-minute months that failed daily validation before March 2025. It checks single-day [Binance archives](https://github.com/binance/binance-public-data) against SHA-256 checksums and compares them with time-bounded futures REST candles. These share an exchange origin. In the [audit output](alternate-days.json), hashes are archive then REST, differences are five-minute aggregate then native daily value, and null means unavailable.

Of 15 discrepancies, 14 involved only volume fields. ETH on December 11, 2019 also differed on prices and its daily archive files were unavailable. Ten dates reproduced the same mismatch across all three delivery methods.

Four alternate versions reconciled internally. The daily archive did so for BTC on November 10, 2023. REST did so for ETH on November 14, 2023 and both contracts on January 29, 2025. Each changed the five-minute inputs. Selecting a version by whether it passes would alter the registered evidence. The June and July 2022 breaks also persisted on both contracts.

The longest registered daily runs remain 974 bars for BTC and 397 for ETH. Even perfect coverage from September 2019 through February 2025 cannot supply three 1,764-day daily folds. No acquisition, warm-up or scoring used the excluded March 2025 through October 2026 window.
