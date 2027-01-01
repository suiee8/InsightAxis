# What each source can establish

All timestamps are UTC. The latest new input hour ends one hour before the call and two hours before entry. For example, a noon entry uses the 09:00 to 10:00 hour and an 11:00 call. This buffer reduces sensitivity to late publication. Apart from the liquidation receipt times, these archives give no assurance of the exact time information was available historically. The audit measures complete hourly records and snapshot freshness. An hourly bar cannot establish that every underlying minute or trade arrived.

| Source | What is new | What limits the test |
| --- | --- | --- |
| Spot versus futures flow | Matched spot taker volume adds a separate market to existing Binance perpetual pressure. | Matched BTC and ETH only. No XAUUSDT or XAGUSDT hourly spot archive in the checked prefixes. No substitute assets. |
| Cross-exchange | Independent Bybit linear contract price compared with Binance perpetual price in the same hour. | Relative returns overlap existing momentum. Hourly prices cannot prove who led at subsecond scale. Metals contracts have short overlap and potentially different trading conventions. |
| Forced orders | Observed liquidation sides, prices and sizes from a third-party capture. | First days only. Unobserved hours are missing, never interpreted as zero forced activity. This cannot support a full-calendar liquidation claim. |
| Order book imbalance | Bid and ask notional at the same snapshot, distinct from executed trades. | A 1% band is coarse and displayed orders may be canceled. |
| Liquidity | Total displayed size relative to its trailing median, independent of side in the rule. | Shares the book feed with imbalance. Tests whether a depth filter improves the previous-direction control. Actual slippage, spread and queue position are unobserved. |

[Binance archive format](https://github.com/binance/binance-public-data) and [Bybit candle fields](https://bybit-exchange.github.io/docs/v5/market/kline) informed the hourly parsing. The [Tardis public sample policy](https://docs.tardis.dev/downloadable-csv-files/api) matched our first-day download and second-day authorization check. The [inventory](inventory.csv) records the two empty Binance liquidation prefixes and 320 days of best quotes per crypto market. The short quote archive was excluded from the multiyear liquidity study.

Binance ZIP hashes match published checksums. Bybit and Tardis hashes record local downloads without independent provider signatures. Binance timestamps are normalized from milliseconds or microseconds. We drop partial or invalid candles, reject duplicate bar times, require matched positive book sides and keep the last valid snapshot in the final ten minutes. Forced orders use the later of exchange and receipt time. Exact duplicate event rows are removed. Signals are joined by exact hour with no forward fill.

[Coverage](coverage.csv) counts valid hours and internal gaps between the first and last usable observations. For liquidations these gaps include unsampled days and hours without observed events. [Candidate scores](scores.csv) separately count available inputs, calls and priced trades on each eligible grid. [Rules](PROTOCOL.md) define lags, thresholds and all five conditions.
