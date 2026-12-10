# Market data providers

The [market registry](../apps/api/src/insightaxis_api/market_registry.json) defines the instruments available in the workspace.

| Asset | Binance instrument | Quote feed | Local chart feed |
| --- | --- | --- | --- |
| Bitcoin | `BTC/USDT` spot | Spot mini ticker | Direct trades and candles |
| Ethereum | `ETH/USDT` spot | Spot mini ticker | Direct trades and candles |
| Gold | `XAU/USDT:USDT` perpetual | USD-M mini ticker | API exchange relay |
| Silver | `XAG/USDT:USDT` perpetual | USD-M mini ticker | API exchange relay |

Gold and silver prices refer to USDT perpetual contracts and can diverge from spot metal prices. Funding has its own costs. The verified pre-holdout archive predates the metals contracts, and the default forward-paper scopes cover BTC and ETH spot. [Evidence scope](EVIDENCE.md)

## Quote and chart behavior

The browser's market worker subscribes to public mini tickers for the Dashboard, Markets, instrument details, and Trading watchlist. The page can use refreshed REST quotes while the stream connects or reconnects. When quotes are unavailable, a timestamped stored close is shown if the API has one. The selected Trading market can also use its chart price when the chart feed is newer than a stored close.

Chart history comes from the API. Spot charts use Binance trades and candle streams. Local metals charts use the backend relay, which assembles trades and reconciles closed bars against REST. In private-host mode, relay-only charts use paged REST refreshes through the web gateway. Demo mode serves its approved snapshot. [Deployment modes](DEPLOYMENT.md)

The default public WebSocket endpoints can be overridden with `NEXT_PUBLIC_BINANCE_WS_URL` and `NEXT_PUBLIC_BINANCE_PERP_WS_URL`. The USD-M endpoint uses the routed market path. Feed availability depends on the operator's region and network. [Binance WebSocket documentation](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect)

Older provider adapters and historical evidence describe their original instruments. [Historical provider notes](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/providers.md)
