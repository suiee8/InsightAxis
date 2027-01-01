# Market data providers

The [market registry](../apps/api/src/insightaxis_api/market_registry.json) defines the instruments available in the workspace.

| Asset | Binance instrument | Quote feed | Local chart feed |
| --- | --- | --- | --- |
| Bitcoin | `BTC/USDT` spot | Spot mini ticker | Direct trades and candles |
| Ethereum | `ETH/USDT` spot | Spot mini ticker | Direct trades and candles |
| Gold | `XAU/USDT:USDT` perpetual | USD-M mini ticker | Direct trades and candles |
| Silver | `XAG/USDT:USDT` perpetual | USD-M mini ticker | Direct trades and candles |

Gold and silver prices refer to USDT perpetual contracts and can diverge from spot metal prices. Funding has its own costs. The verified pre-holdout archive predates the metals contracts, and the default forward-paper scopes cover BTC and ETH spot. [Evidence scope](EVIDENCE.md)

## Quote and chart behavior

The browser's market worker subscribes to public mini tickers for the Dashboard, Markets, instrument details and Trading watchlist. Each page can use refreshed REST quotes while the stream connects or reconnects. When quotes are unavailable, a timestamped stored close is shown if the API has one. During streaming the headline and selected watchlist price follow the chart's most recent trade. The 24-hour change uses the current quote's opening reference.

Chart history comes from the API. The worker uses separate connections for Binance spot and USD-M perpetuals. It reconciles aggregate trades against candle updates using the last included trade ID. The public site, local workspace and private host use this path. A socket opening or a successful history request alone cannot mark a chart as streaming. On a silent or interrupted stream the worker checks for missed bars and refreshes candles every five seconds. An unsuccessful refresh leaves the chart visible with a stale status. Offline demo mode uses only the approved snapshot. [Deployment modes](DEPLOYMENT.md)

The default public WebSocket endpoints can be overridden with `NEXT_PUBLIC_BINANCE_WS_URL` and `NEXT_PUBLIC_BINANCE_PERP_WS_URL`. The USD-M endpoint uses the routed market path. Feed availability depends on the operator's region and network. [Binance WebSocket documentation](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect)

Older provider adapters and historical evidence describe their original instruments. [Historical provider notes](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/providers.md)

## Four-market check on 17 December 2026

Keep Binance for the instruments in the registry. The [public archive](https://github.com/binance/binance-public-data) supplies checksummed candles for the same venue and contracts. Local comparisons below are a small sample from one network. Quote age measures freshness, not absolute price accuracy.

| Source | Observed or documented use | Decision |
| --- | --- | --- |
| Binance | Five latest-trade requests per spot pair. Median trade age at receipt was 0.21 s for BTC and 0.40 s for ETH. | Keep direct quotes and native candles. |
| [CoinGecko](https://docs.coingecko.com/reference/simple-price) | Five public BTC and ETH USD quote samples had a median reported age of 40.75 s. A [range query](https://docs.coingecko.com/reference/coins-id-market-chart-range) for 15 December UTC returned 25 hourly prices including both midnights for each asset. | Useful as a broad USD reference. These prices cannot verify individual USDT fills or reconstruct one-minute volume. |
| [CoinMarketCap](https://coinmarketcap.com/api/documentation/changelog) | Market-pair and capitalization context. Latest quotes returned HTTP 401. | No measured advantage. |
| [CoinDesk Data](https://developers.coindesk.com/documentation/data-api/spot) | Venue-specific trades, timestamps and minute candles could independently check ingestion. Binance latest tick returned HTTP 401. | Compare matching trades and closed bars before adoption. |
| [Amberdata](https://www.amberdata.io/cboe-digital-market-data) | Historical depth and order-book events could support slippage research. A spot ticker probe returned HTTP 403. | Coverage for these exact contracts and improvement over existing depth data remain unverified. |

No authenticated plans were benchmarked. Access errors do not measure feed quality. A future test should align instrument, quote currency, interval boundaries and trade timestamps. Compare availability, age, missing bars, OHLCV disagreement and cost on the same dates. Evaluate any new feature on later observations for each market separately.

### Offline archive and forecast checks

The local 1m and 15m coverage reports gained five complete UTC days per market. BTC and ETH gained 12–16 December and metals gained 11–15 December. The 16 December metals files were unavailable. REST returned all 96 intervals for both contracts that day. They remain outside the checksummed archive. REST and native archive OHLCV agreed on all 576 tested 15m bars across 15–16 December where both were available.

| Market | Verified 1m bars | Missing minutes within available partitions | Recent 1m bars from 1 November |
| --- | ---: | ---: | ---: |
| BTC spot | 3,824,014 | 9,266 | 66,240 |
| ETH spot | 3,824,013 | 9,267 | 66,240 |
| Gold perpetual | 64,800 | 0 | 64,800 |
| Silver perpetual | 64,800 | 0 | 64,800 |

BTC gaps were confined to 2018–2023. The importer rejected 1,201 February 2018 rows per crypto pair. Rejections and missing minutes can overlap. The excluded period from March 2025 through October 2026 is outside these totals. No candles were imputed. Six silver 15m opens differed by 0.01 from minute aggregation, one in November and five on 13 December. All recent closes agreed. Source records remain separate.

The [offline comparison](../scripts/research/matched_history.py) uses the same 45 days for all markets, five lagged returns, ridge penalty one, a seven-day gap and 672 one-step predictions on 9–15 December UTC. It compares training on the first 26 and 31 days. This tests sample length. The newly downloaded days contribute to evaluation. Mean absolute error is in basis points of 15-minute log return. Lower is better.

| Market | 26 days | 31 days | No change |
| --- | ---: | ---: | ---: |
| BTC | 22.3070 | 22.2397 | 22.0809 |
| ETH | 21.7217 | 21.6845 | 21.6445 |
| Gold | 9.5330 | 9.5322 | 9.5876 |
| Silver | 18.2572 | 18.2271 | 18.2158 |

One week does not establish a reliable improvement. The separate standard forecast run uses the longest continuous segment per instrument, so the recent crypto extension does not enter those older fits. Both metals still lack enough daily bars. The Learning API reads the updated local reports. Neither run promotes a policy.

With the local archives present, reproduce the matched study from the repository root.

```powershell
apps/api/.venv/Scripts/python.exe scripts/research/matched_history.py --until 2026-12-16
```

The [registered paper recorder](PHASE25.md) is separate. On 17 December its identity check failed after the JSON dependency migration. Once the compatibility checks reproduced all 32 trials, the recorder recovered the 16 December sessions for all four contracts. It keeps the original registration. These receipts remain separate from the [expanded historical tests](EXPANDED-RESULTS.md).
