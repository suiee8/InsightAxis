# InsightAxis

Real-time charts for any asset, plus an analyst agent whose every number comes from a
deterministic tool. Zero cost by default: no paid services and no API keys are needed to run it.

**Status: Phase 5 of 8.** Working today:

- the InsightAxis shell (Dashboard, Atlas, Collection) with universal symbol search (Ctrl/Cmd+K)
  across Binance, Bybit, Coinbase and Yahoo Finance;
- live crypto charts streamed straight from the exchange into your browser (Binance, Bybit), or
  through the InsightAxis relay (Coinbase, Binance perps);
- stocks, ETFs, FX, futures and indices from Yahoo Finance, clearly marked as delayed;
- a multi-pane chart (default: price + HMA 21, volume, RSI 14, MACD 12/26/9) computed incrementally in
  a Web Worker, with scroll-back to 100k+ bars cached locally in DuckDB;
- 14 selectable indicators (HMA, ALMA, KAMA, ZLEMA, T3, VWAP, Supertrend, Bollinger, Keltner, RSI,
  MACD, ADX, RSI divergence, OBV), each with a visible lag chip and TA-Lib parity tests;
- structure and pattern layers, off until you switch them on: swings, BOS/CHoCH, liquidity sweeps, supply and
  demand zones, 20 candlestick patterns and confirmed chart patterns (double top/bottom, head and shoulders,
  triangles). Closed bars only; nothing is repainted;
- volume delta and CVD from real taker-buy volume (Binance), live order-book imbalance (Binance spot), and Elliott Wave
  candidates at three degrees with scores, invalidation levels and the full rule table. Where a venue gives no buy/sell
  split the chart says n/a; nothing is estimated;
- 12 drawing tools (trend, ray, lines, channel, Fib, rectangle, measure, long/short position, text)
  saved per symbol in your browser, with undo/redo;
- reconnect with backfill, clock-skew detection and a freshness badge on every feed;
- funding and open interest for crypto, and a market heatmap.

> **Yahoo Finance data is for personal use only.** Stocks, ETFs, FX, futures and indices come from
> Yahoo through the unofficial `yfinance` library. Yahoo does not license that data for redistribution,
> so do **not** run InsightAxis with Yahoo enabled in a public or shared deployment. Remove `yahoo` from
> `IA_VENUES` there and use a licensed provider instead (see [docs/providers.md](docs/providers.md)).
> Charts keep labelling Yahoo data "Delayed" or "Market closed".

Reports: [Phase 1](docs/phases/phase-1.md), [Phase 2](docs/phases/phase-2.md), [Phase 3](docs/phases/phase-3.md), [Phase 4](docs/phases/phase-4.md), [Phase 5](docs/phases/phase-5.md). Roadmap, deferred items and what has been verified: [PROGRESS.md](PROGRESS.md). Providers:
[docs/providers.md](docs/providers.md).

## 5-minute quickstart

### Option A: Docker

Prerequisite: Docker Desktop (or Docker Engine with Compose v2.24+).

```bash
git clone <this repo> insightaxis && cd insightaxis
docker compose up --build
```

Open http://localhost:3000. The API is at http://localhost:8000/health. Both ports bind to
127.0.0.1 only (docker-compose.yml publishes `127.0.0.1:8000` and `127.0.0.1:3000`, never `0.0.0.0`; a test checks this), so nothing else on your network can reach them. Candle history is cached in the `ia-data` volume.

### Option B: no Docker

Prerequisites: Node.js 20.9+ (24 recommended) and [uv](https://docs.astral.sh/uv/getting-started/installation/).
uv installs Python 3.13 automatically; you do not need Python preinstalled.

```bash
git clone <this repo> insightaxis && cd insightaxis
npm run dev
```

The first run installs npm and Python dependencies, then starts the API on :8000 (auto-reload)
and the web app on :3000. Ctrl+C stops both. History is cached in `./data/ohlcv.duckdb`.

Production build without Docker: `npm run build && npm start`.

## Using it

- **Ctrl/Cmd+K** (or `/`) opens symbol search: try `ETH`, `AAPL`, `EURUSD`, `gold`, `^NSEI`.
  Enter opens a symbol; Alt+Enter adds it to the watchlist.
- Scroll left on the chart to load older history. Keyboard on the chart: arrows pan, `+`/`-` zoom,
  Home returns to the live edge.
- `?bars=100000` in the URL preloads 100k bars (the first load fetches them from the exchange;
  later loads come from the local cache).

## Tests

```bash
npm test                         # indicators, live-bar/relay logic, API (Vitest + pytest)
IA_LIVE_TESTS=1 npm run test:api # also calls Binance, Bybit, Coinbase and Yahoo
npm run e2e                      # browser suite against a running stack (uses installed Edge; IA_BROWSER=chrome for Chrome)
node scripts/e2e/bench.mjs 100000  # 100k-candle benchmark against a running stack
```

`npm run e2e` checks the live paths (direct, relay, delayed poll), tick-to-pixel latency,
symbol search, scroll-back paging, a simulated network outage with backfill, clock offsets,
the Motion toggle, the Atlas 3D stage, the heatmap and the mobile layout. It writes screenshots
and `report.json` to `artifacts/e2e/`.

## How it fits together

```
Browser Web Worker ──wss──► Binance / Bybit public WebSockets          (direct)
        │          ──ws───► InsightAxis relay ──ccxt.pro──► Coinbase, Binance perps   (relay)
        │                                     ──yfinance───► Yahoo Finance            (poll, delayed)
        └──https──► InsightAxis API ── DuckDB cache ── ccxt / yfinance REST (history, backfill, search)
```

Each stream uses exactly one live path. Details: [docs/architecture.md](docs/architecture.md).

## Configuration

Everything works without configuration. To override defaults, copy `.env.example` to `.env`.
`NEXT_PUBLIC_*` values are public (they are compiled into the browser bundle); never put a
secret in them. API keys for the analyst's LLM providers are entered in
Settings > AI Models and stored encrypted (AES-256-GCM) on the server, never in the browser. Set `IA_MASTER_SECRET`
(16+ characters, kept outside the data volume) for the stronger setup; without it a random secret is created in the data directory, the API logs a warning at startup and Settings > AI models shows a banner. `.env.example` has commands that generate one. `.env` is git-ignored.

## Design

The interface uses the Crystal Observatory design system: pure black, monochrome, crystalline
3D specimens, the template's type scale, spacing, easing, Motion toggle and skip link. 3D and
ambient effects stay out of the chart canvas. The one intentional deviation: candles default to
luminous white (up) and graphite (down) with one cool accent for overlays, and a one-click
classic green/red mode.

## Licenses and disclaimer

See [LICENSES.md](LICENSES.md). Yahoo Finance data is for personal use only and must not be used in public deployments. InsightAxis is for
information and research. It is not investment advice, and it does not place trades.
