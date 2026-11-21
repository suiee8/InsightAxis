# Architecture (Phase 1)

## Repository

| Path | What |
|---|---|
| `apps/web` | Next.js 16 (App Router, Turbopack, React Compiler, Cache Components), React 19.2, Tailwind v4, Zustand, three.js/R3F |
| `apps/api` | FastAPI on Python 3.13 (uv-managed), Pydantic v2, ccxt, numpy 2, Polars, numba, TA-Lib, DuckDB |
| `packages/indicators` | Streaming indicators in TypeScript, shared by the worker and tests |
| `packages/ew-engine` | Elliott Wave engine (Phase 5) |
| `packages/agent` | Analyst agent and provider registry (Phase 6, bring-your-own-key) |
| `docs/` | Architecture, phase reports, change orders, design reference |
| `scripts/` | Dev runner, standalone staging, browser smoke test |

## Live data path (browser-direct)

1. `MarketClient` (main thread) owns one Web Worker per tab (`lib/market/market.worker.ts`).
2. The worker opens one combined-stream WebSocket to `wss://stream.binance.com:9443/stream`
   with `<sym>@aggTrade`, `<sym>@kline_<tf>` and `<sym>@miniTicker`, and adjusts
   subscriptions with `SUBSCRIBE`/`UNSUBSCRIBE` (spaced 250 ms apart; Binance allows 5/s).
3. On `open`, the worker subscribes first, buffers messages, then fetches history from the API
   (`GET /api/v1/candles?format=columns`). Buffered messages replay once history is seeded.
4. `LiveBarAssembler` merges the two streams:
   - aggTrades move close, high, low and volume as soon as they arrive;
   - klines (every ~2 s) are authoritative up to their last trade id `L`; the forming bar is
     rebuilt as kline + trades with id > `L`, so no trade is counted twice;
   - the first trade of a new bucket closes the previous bar provisionally; the `x = true`
     kline then confirms it or emits an `amend`;
   - empty buckets are filled with flat zero-volume bars (as Binance does); gaps over 300 bars
     trigger a history reload instead.
5. `IndicatorBank` evaluates indicators: `peek()` for the forming bar (no state change),
   `commit()` on close (keeps a one-bar undo copy), `amend()` to replace the last closed bar.
   Every operation is O(1) per tick.
6. The worker posts `updates` (bar + indicator values) with the receipt timestamp. The main
   thread calls `series.update()` on Lightweight Charts, which draws in its own rAF.

Reconnects use exponential backoff with full jitter (0.5 s base, 30 s cap). The feed is flagged
`stale` after 6 s without data and force-reconnected after 20 s.

## Latency measurement

- **tick→pixel**: from the WebSocket `message` event in the worker (`performance.timeOrigin +
  performance.now()`) to a `requestAnimationFrame` callback registered right after
  `series.update()`. Lightweight Charts schedules its draw in a rAF during `update()`
  (verified in the 5.2.1 bundle), so our callback runs after that frame's drawing.
  Display scan-out adds up to one more frame and is not included.
- **exchange→browser**: receipt time minus Binance's event time `E`. This includes any offset
  between your clock and Binance's; clock-skew correction arrives in Phase 2.

## History path

`GET /api/v1/candles` validates input (symbol regex, timeframe enum, limit bounds), calls
`ccxt.fetch_ohlcv`, de-duplicates and sorts rows, and computes `is_closed` from the server clock.
Upstream failures return 503; the API never fabricates bars. The canonical schema is
`symbol, venue, timeframe, ts, o, h, l, c, v, is_closed` (`format=rows`); the app uses the
columnar form of the same schema.

Middleware order per request: request log → CORS (exact origins) → security headers →
token-bucket rate limit on `/api/*` → gzip. Logs are JSON lines; query strings and headers are
never logged.

## Chart engine adapter

`ChartEngine` (`lib/chart-engine/types.ts`) is the boundary between the dashboard and the
renderer. The default implementation wraps Lightweight Charts 5.2.1: four panes (price + HMA,
volume, RSI, MACD), styles (candles, hollow, Heikin-Ashi, line, area), mono and classic
palettes, legends with each indicator's effective lag, keyboard pan/zoom, PNG export and data
conflation for very large histories. A licensed Advanced Charts implementation can be added
behind a flag without touching the dashboard.

## Effective lag

Shown next to each indicator. It is the centroid of the smoothing kernel's impulse response
(group delay at zero frequency), in bars. Tests verify the analytic values numerically by
pushing an impulse through the streaming implementation. HMA 21 ≈ 0.3 bars; RSI 14's Wilder
smoothing = 13 bars; MACD's EMAs = 5.5 and 12.5 bars plus 4 for the signal line.

## Design system and motion

`globals.css` carries the template's tokens and component classes. The starfield and the
particle "assembly" are 2D canvases ported from the template; the crystal specimens use the
template's refraction shader converted to GLSL 3.00 in a three.js `RawShaderMaterial` under
React-Three-Fiber. R3F loads only on Atlas pages, renders on demand (~17 fps idle sway), and
its WebGL context is released entirely when Motion is off. A pre-paint script applies the
stored or system motion preference before first render.
