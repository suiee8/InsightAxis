# Market-data providers

| Venue id | Asset classes | History | Live bars reach the browser | Delayed | Status |
|---|---|---|---|---|---|
| `binance` | Crypto spot, linear perps, PAX Gold and EUR/USDT | ccxt REST | Spot: browser-direct (`stream.binance.com`). Perps: backend relay (ccxt.pro), because `fstream.binance.com` was unreachable from the build network's browser | No | Enabled |
| `bybit` | Crypto spot, linear perps | ccxt REST | Browser-direct (`stream.bybit.com/v5/public/{spot,linear}`) | No | Enabled |
| `coinbase` | Crypto spot (and Coinbase International perps) | ccxt REST | Backend relay (ccxt.pro trades) | No | Enabled |
| `gate` | Crypto spot and xStocks | ccxt REST | Backend relay (ccxt.pro trades) | No | Enabled |
| `okx` | Crypto spot, swaps | ccxt REST | Backend relay | No | **Off by default**: REST timed out from the build network (WebSockets worked). Enable with `IA_ENABLE_OKX=true` (or list `okx` in `IA_VENUES`) |
| `yahoo` | Stocks, ETFs, funds, FX, futures, indices | yfinance | Backend relay polling every 15 s | **Yes** | Legacy opt-in. Free, unofficial, **personal use only: never in public deployments** |

All market-data calls are public and unauthenticated. No keys are needed. Availability varies by venue, listing status and region.

The Atlas and global heatmap use exchange products. Stock and index-ETF entries track tokenized spot markets. The euro pair is quoted in USDT, and PAX Gold is a gold-backed token. The heatmap lists missing quotes by product and search only returns markets reported by the venue. Yahoo markets outside these mappings have no automatic substitute.

## How live data is routed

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
