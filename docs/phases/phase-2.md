# Phase 2 report: data layer, symbol search, reconnect/backfill, freshness

## Delivered

**Providers** (`apps/api/src/insightaxis_api/providers/`): one `Provider` interface; ccxt for
Binance, Bybit, Coinbase (OKX available, off by default); yfinance for stocks, ETFs, FX, futures
and indices (marked delayed everywhere). Instruments carry asset class, market type, delayed
flag, supported timeframes, price precision and the live `transport`. See `docs/providers.md`.

**Storage**: DuckDB OHLCV store (`data/ohlcv.duckdb`) with a coverage table, so stored ranges and
ranges known to be empty are never refetched; only final bars are stored (provider-specific
settle time); `export_parquet()` writes a Hive-partitioned zstd Parquet copy. Upserts dedupe by
`(venue, symbol, tf, ts)`.

**History API**: `/api/v1/candles` serves the latest N bars, pages backwards (`end`) and
backfills (`since`); it fills gaps from the provider and falls back to the store (flagged
`stale`) when upstream fails. It never fabricates bars.

**Universal search**: `/api/v1/symbols/search` queries every provider in parallel (6 s timeout
each), ranks and dedupes, and reports venues that failed. Market lists are pre-loaded at startup.
In the UI: a command palette on Ctrl/Cmd+K or "/", asset-class filters, keyboard navigation and
"add to watchlist". The watchlist is editable and persisted.

**Live data**, one path per stream, never two in parallel:
- browser-direct: Binance spot and Bybit spot/perps (new Bybit adapter, 20 s heartbeat);
- backend relay on `/ws/v1/live` (Origin-checked, per-client and per-connection limits,
  back-pressure drops forming updates first): ccxt.pro trades for Coinbase and Binance perps,
  with REST reconciliation of every close; Yahoo polled every 15 s, sending only changes.
- All sources feed one `applyEvents` function, so bars, indicators and chart cannot diverge.

**Reliability**: exponential backoff with full jitter; reconnect on silence; online/offline
events reconnect immediately; after every reconnect the worker backfills from the last committed
bar via `since=` and merges (commit/amend) before replaying buffered messages; gaps over 300 bars
trigger a reload.

**Clock skew**: the API measures each exchange's clock offset NTP-style every 5 minutes
(`/api/v1/time`, flagged in `/health` above 1 s); the browser measures its offset to the API, so
exchange→browser latency is clock-corrected, and a badge appears when the browser is more than
1 s off.

**Freshness badges** per stream: Live, Live · relay, Delayed, Market closed, Stale, Reconnecting,
Error, with the source, transport and last-update age in the tooltip.

**Deep history**: scroll near the left edge to page in 5,000 older bars; `?bars=N` preloads up to
250,000 bars. The chart adapter hands Lightweight Charts only a window of bars around the view.
Without that window, each tick rebuilt every series' full point list, which at 100k bars meant
multi-second main-thread stalls. Conflation is switched on only for very wide windows; in
5.2.1, conflation also makes `setVisibleLogicalRange` a no-op.

**Other**: derivatives context (funding, next funding time, open interest) for crypto with a
linear perp; quotes endpoint; Atlas heatmap (Binance top 30 by volume; global benchmarks, FX,
commodities and large caps from Yahoo, delayed); Atlas asset classes now live or delayed.

## Verified

| Claim | Evidence |
|---|---|
| Unit tests | 77 API (store, coverage, history service, relay assembler/poll diff/trade source, WS gateway origin and validation, providers, search, clock) + 17 web (assembler incl. Bybit-style cut, `applyEvents`, Bybit/Binance payloads, routing) + 49 indicators |
| Real providers | `IA_LIVE_TESTS=1`: Binance, Bybit and Coinbase each return 1,500 contiguous 1m bars and page back correctly; Binance perp funding and OI; Yahoo AAPL daily, EURUSD=X 5m, search "gold" → GC=F |
| Relay against real upstreams | `scripts/e2e/relay-probe.mjs`: Coinbase trades (exchange→relay p50 217 ms), Binance perp (108 ms), Yahoo FX reported "market closed" with the last session |
| Browser suite (Edge, live data) | 25/25 passed (`npm run e2e`). Binance direct tick→pixel p50 17.7 ms / p95 32.6 ms (n = 444) in the final run, p50 18.7 / p95 25.9 ms in the one before; Bybit perp direct; Coinbase via relay; Yahoo marked delayed / market closed; 4h disabled for Yahoo; search across Yahoo and exchanges; scroll-back paging 2,001 → 7,001 bars; 30 s offline → reconnect → "Backfilled 3 bars"; clock offsets binance −9 ms, bybit +90 ms, coinbase −293 ms; heatmap 30 crypto + 24 global tiles; mobile layout |
| `docker compose up` (fresh volume) | Both containers healthy; the same browser suite passed 25/25 against the containers (Binance direct tick→pixel p50 18.2 ms / p95 78.7 ms, n = 768, in a busier market). The first Docker run caught a real bug: DuckDB 2.x rejects new work on a connection holding an unfetched INSERT result, which made page-back return HTTP 500. The store now uses one cursor per operation, and a regression test fails without the fix and passes with it |
| 100k candles (real BTC/USDT 1m) | `scripts/e2e/bench.mjs 100000`: load 3–5 s from the DuckDB cache (~40 s on the first, uncached run); pan at the default zoom 60 fps (p95 frame 16.8 ms); **whole 100k series on screen**: pan 51.6 fps average, p95 frame 16.9 ms, worst frame 183 ms; zooming out to all 100k: 48 fps average with a one-off 0.7 s frame when the full series is handed to the chart; live tick→pixel at the live edge with 100k loaded: p50 38 ms, p95 78 ms (n = 304) |

## Assumed or not met yet

- **"60 fps with 100k candles"**: met at normal zoom and on p95 frame time with the whole series on
  screen, but the average there is 48–52 fps and there are one-off long frames when the window
  expands. Phase 8 will look at moving data preparation into the worker and using a custom series
  for the indicator panes.
- **Zoomed far out** (more than 20,000 bars on screen), live updates are batched to one draw per
  second, because Lightweight Charts rebuilds the whole series on each update. Such updates are
  excluded from the tick→pixel figure.
- **Memory**: about 0.8 GB JS heap after zooming over 100k bars in the benchmark (headless Edge).
- **Liquidations** are not wired (`watchLiquidations` exists for Bybit/Binance via ccxt.pro);
  they come with the Phase 6 `derivatives_context` tool.
- **Paid providers and OpenBB**: interface documented, adapters not written (no accounts to test with).
- **OKX**: off by default because its REST API timed out from this network.
- **Yahoo** coverage of thinly traded symbols, pre/post-market and corporate actions (`auto_adjust=False`, so prices are unadjusted) was not reviewed.
- **Headless timings** approximate a visible, GPU-composited window.

## Decisions for you

1. **Default watchlist** now mixes all three transports (Binance, Bybit perp, Coinbase, S&P 500, AAPL,
   EUR/USD, gold). Change it if you prefer.
2. **Search ranking** puts exact crypto ticker matches first (e.g. "gold" shows the GOLD perpetual
   above Yahoo's GC=F). An alternative is to rank by asset class when the query is a common word.
3. **OKX**: keep it off by default, or enable it if it is reachable from where you run InsightAxis.
