# Market data providers

| Asset | Instrument | Transport |
| --- | --- | --- |
| Bitcoin | Binance `BTC/USDT` spot | Direct exchange WebSocket |
| Ethereum | Binance `ETH/USDT` spot | Direct exchange WebSocket |
| Gold | Binance `XAU/USDT:USDT` perpetual | Backend exchange relay |
| Silver | Binance `XAG/USDT:USDT` perpetual | Backend exchange relay |

The trades and candles shown on each chart belong to its exact exchange instrument. The metals charts show USDT perpetual contracts and can diverge from spot USD. Funding is separate from the execution fee and slippage. The legacy paper-tracking path accepts the two spot assets only. The verified pre-holdout archive predates the launch of the metals contracts. [Binance listings](https://www.binance.com/en/learn/binance-futures-tradfi-perpetual-contracts)

Search and quote requests only use the active registry. Live status requires exchange events. Reconnecting clients backfill from the last committed bar, and the relay verifies closed bars against REST. Exchange availability varies by region and network. [Binance market streams](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect)

## Transport implementation and historical integrations

`transport` on every instrument tells the browser what to do:

- `direct`: the Web Worker opens the exchange's public WebSocket (trades + klines) and assembles
  bars itself.
- `relay`: the worker subscribes on the API's `/ws/v1/live`; the backend streams trades with
  ccxt.pro, assembles bars, and reconciles each close against REST.
- `poll`: same relay socket; the backend polls the provider (Yahoo) and sends only changes.

The two paths never run in parallel for the same stream.

## Yahoo Finance limits

Yahoo data is licensed for personal use only. Do not expose a deployment that serves Yahoo data to
other people; remove `yahoo` from `IA_VENUES` there and plug in a licensed provider.

## Symbol search ranking

`query_intent()` decides what the user meant. Plain words that appear in instrument names ("gold",
"apple") rank commodities, indices and stocks first; crypto only leads when its real name equals the
query ("bitcoin"). Tickers and pairs ("BTC", "eth", "ETHUSDT", "ETH/USDT", "AAPL", "GOLD" typed in
capitals) keep exact matches first. The API returns the chosen `intent` with the results.

- Intraday depth: 1m about 30 days, 5m-30m about 60 days, 1h about 2 years; daily bars go back decades.
- No 4h bars (the timeframe is disabled in the UI for Yahoo instruments).
- Regular session only (`prepost=False`). Bar times follow the exchange session (09:30 New York), not
  UTC multiples.
- Bars are treated as final 90 s after their bucket ends, and the most recent 30 minutes are never
  marked as "covered" in the store, so late corrections from Yahoo are picked up.
- Data may be delayed by the exchange or by Yahoo; every Yahoo chart says "Delayed" (or "Market closed").

## Adding a paid provider (Polygon, Twelve Data, Finnhub, Alpaca, ...)

Implement the `Provider` protocol in `apps/api/src/insightaxis_api/providers/base.py`:

| Method | Purpose |
|---|---|
| `instrument(symbol)` | Metadata: asset class, market type, delayed flag, `transport`, supported timeframes, price precision |
| `search(query, limit)` | Results for the universal search |
| `fetch_range(symbol, tf, start, end)` | Every bar in a range (paginate internally) |
| `fetch_latest(symbol, tf, n)` | Latest bars including the forming one |
| `earliest(...)`, `session_factor(...)` | History depth limits and session length, used to size requests |
| `quotes(symbols)` | Watchlist / heatmap quotes |
| `server_time()` | Clock-skew monitoring (return `None` if unavailable) |
| `settle_ms` | How long after a bucket ends a bar is final |

Register it in `build_providers()` and in `KNOWN_VENUES`. Keep keys in `.env`, read them in the
provider's constructor, and never return them from any route. For a real-time stream, add a relay
source in `relay/sources.py` (or a browser adapter in `apps/web/src/lib/market/venues.ts` if the
venue offers a public, CORS-free WebSocket that needs no key).

These adapters are not written yet: none can be tested without an account, and the brief asks
not to fake data.

## OpenBB

OpenBB (AGPL-3.0) stays out of the core. The plan is an optional provider that calls a separately
run OpenBB API over HTTP for fundamentals, macro data and the economic calendar; it will be wired
when it is needed. Phase 6 did not need it: `macro_context` reads delayed Yahoo quotes (VIX, dollar index, 10-year yield index, S&P 500)
through the existing API, and says `macro` is unavailable when Yahoo is switched off. OpenBB is not installed.
