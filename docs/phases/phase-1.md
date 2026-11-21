# Phase 1 report: scaffolding, shell, live BTC/USDT

## Delivered

- Monorepo: `apps/web`, `apps/api`, `packages/indicators`, `packages/ew-engine` and
  `packages/agent` (placeholders), `docs/`, `docker-compose.yml`, `LICENSES.md`, README.
- InsightAxis shell on the Crystal Observatory design system: Dashboard, Atlas (asset classes as
  crystal specimens, 3D inspector), Collection (honest empty states), Motion toggle with
  pre-paint boot, skip link, `viewport-fit=cover`, `theme-color #000000`.
- Live Binance spot candles, browser-direct over WebSocket, assembled in a Web Worker from
  aggTrades + klines; history from the API (ccxt).
- Chart: Lightweight Charts 5.2.1 behind a `ChartEngine` adapter; panes for price + HMA 21,
  volume, RSI 14, MACD 12/26/9; candles, hollow, Heikin-Ashi, line, area; mono and classic
  palettes; legends with effective lag; keyboard pan/zoom; PNG export.
- Streaming indicators (HMA, WMA, EMA, RSI, MACD, Heikin-Ashi): O(1) per tick, forming bar via
  `peek()`, one-bar undo for venue corrections.
- API: `/health`, `/api/v1/candles` (columns or rows), strict CORS, input validation, token-bucket
  rate limit, security headers, JSON request logs.

## Verified (by a check that asserts it)

| Claim | Evidence |
|---|---|
| Pinned stack installs and builds | `npm install`, `uv sync`, `next build`, `docker compose build` all succeed |
| Streaming indicators equal TA-Lib 0.8.3 within 1e-6 | `packages/indicators/test/talib-parity.test.ts` (WMA 10/21, EMA 20, RSI 14 with flat runs, MACD 12/26/9; 3000 bars) |
| Forming-bar ticks never change committed values | `bank-and-lag.test.ts`, `streaming.test.ts` (peek leaves no trace; amend equals a clean replay) |
| Effective-lag labels are correct | Impulse-response centroid tests for EMA, WMA, HMA, Wilder RMA |
| Live-bar merge is exact | `live-bar.test.ts`, including a 5000-trade randomized stream with lagging klines |
| Live prices come from the exchange in the browser, not the API | `npm run e2e`: feed transport `direct`, URL `wss://stream.binance.com:9443`, no request to the API's WebSocket |
| Tick-to-pixel < 100 ms on a live crypto feed | Docker stack, headless Edge, 30 s of live BTC/USDT: p50 18.9 ms, p95 27.5 ms, max 29.2 ms (n = 42). Local run: p50 14.4, p95 24.3 ms (n = 58) |
| Pan/zoom ~60 fps with 1000 bars | Mouse drag + wheel in headless Edge: 60.0 fps average, p95 frame 16.9 ms |
| Motion toggle is instant, persists, and releases WebGL | e2e: `motion-off` class and `aria-pressed=false` immediately; R3F canvas count goes to 0 and the poster returns |
| Branding | e2e: title and wordmark say InsightAxis; the word "Facet" does not appear in rendered UI text |
| Mobile | e2e at 390×844: no horizontal overflow, chart 372×506 px |
| No secrets in browser storage | e2e: localStorage holds only `ia.dashboard.v1` and `ia.motion.v1` |
| API validation, CORS, rate limit, no fabricated data on upstream failure | `apps/api/tests/test_api.py` |
| Real Binance history | `IA_LIVE_TESTS=1` live test against Binance REST |
| `docker compose up` works | Both containers healthy; the e2e suite passed 16/16 against the containers |

## Assumed or not yet measured

- **60 fps with 100k candles**: not measured. Phase 1 loads 1000 bars (one Binance page).
  Conflation is enabled and the indicator bank computes 100k bars in well under 1.5 s in a unit
  test, but chart frame times at 100k are a Phase 2 (paged history) / Phase 8 (perf) item.
- **Latency under heavy flow**: the measurement window was a quiet market (about 2–3 Binance
  messages per second). A synthetic high-rate replay is planned for the Phase 8 perf pass.
- **exchange→browser** shows about 300 ms and includes the offset between this machine's clock
  and Binance's. Clock-skew detection is Phase 2; until then treat that number as unreliable.
- **Headless numbers**: frame timing in headless Edge approximates, but is not identical to, a
  visible window with GPU compositing.
- **Lighthouse ≥ 90 with Motion off**: not run yet (Phase 8). The dashboard does not load three.js.
- **Template rights**: the template package states no license for its code, images or meshes.
- **ARM64 Docker hosts** (Apple Silicon): not tested; the TA-Lib and numba wheels used were x86_64.

## Not in Phase 1 (by plan)

Backend WebSocket relay fallback, DuckDB/Parquet history, reconnect backfill, clock-skew
detection and symbol search (Phase 2); drawing tools and KLineChart evaluation (Phase 3);
pattern engines (4); Elliott Wave (5); agent and Settings > AI Models (6); ledger (7).

## Decisions for you

1. **Watchlist and default venue**: Phase 1 uses six Binance spot pairs. Tell me if you want a
   different default list or venue (Bybit, OKX and Coinbase arrive in Phase 2).
2. **Backtesting engine (Phase 7)**: vectorbt's open-source edition is Apache-2.0 with the
   Commons Clause. I plan a custom Polars/numba engine as the default and vectorbt only as an
   optional extra. Say so if you prefer otherwise.
3. **Template license**: confirm you have rights to the template's images and meshes for any
   public deployment.
4. **Git identity**: commits use a repo-local identity "Kiro build agent
   <161082197+suiee8@users.noreply.github.com>". Set your own with `git config user.name/user.email`.
