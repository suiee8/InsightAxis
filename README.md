# InsightAxis

Real-time charts for any asset, plus an analyst agent whose every number comes from a
deterministic tool. Zero cost by default: no paid services and no API keys are needed to run it.

Development and verification status is in [PROGRESS.md](PROGRESS.md) and [docs/acceptance.md](docs/acceptance.md).
The [evidence report](docs/EVIDENCE.md) records the registered Phase 10 results and the Phase 11 real-data replay.
The [Phase 11 full-history report](docs/phases/phase-11-full-history.md) covers seeded markets, risk comparisons and browser evidence. The [live acceptance checklist](docs/LIVE-ACCEPTANCE.md) covers local feeds and paper logging. All 21 registered configurations remain Unvalidated.

Working today:

- an **Analyze** button that runs the indicator, pattern and Elliott Wave engines on the server and returns a verdict
  (bias, rule-based confidence, entry/stop/targets) in which every number comes from a tool result. A model you choose
  may write the explanation (bring your own key, no default vendor); without one the verdict is built from the engines alone;
- a verdict ledger that resolves each plan from later bars, calibration that stays "insufficient data" until there are
  enough samples, a backtest engine with walk-forward, and alerts (in the app, Web Push, optional Telegram);

- the InsightAxis shell (Dashboard, Atlas, Collection) with universal symbol search (Ctrl/Cmd+K)
  across Binance, Bybit, Coinbase and Gate;
- live crypto charts streamed straight from the exchange into your browser (Binance, Bybit), or
  through the InsightAxis relay (Coinbase, Binance perps);
- tokenized stocks and index ETFs via Gate xStocks, plus Binance spot gold-backed and EUR/USDT pairs;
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

Exchange instruments trade at their own prices and can have different hours, liquidity and availability from their underlying assets. Yahoo Finance remains an explicit personal-use legacy provider. The default configuration uses exchange feeds.


Reports: [Phase 1](docs/phases/phase-1.md), [2](docs/phases/phase-2.md), [3](docs/phases/phase-3.md), [4](docs/phases/phase-4.md), [5](docs/phases/phase-5.md), [6](docs/phases/phase-6.md), [7](docs/phases/phase-7.md), [8](docs/phases/phase-8.md).
Roadmap, deferred items and what has been verified: [PROGRESS.md](PROGRESS.md). Acceptance against the original criteria: [docs/acceptance.md](docs/acceptance.md).
Security model: [docs/security.md](docs/security.md). Market-data providers: [docs/providers.md](docs/providers.md).

## Archive-backed evidence

Set `IA_EVIDENCE_DIR` to the verified Binance archive root containing `history.duckdb` and `parquet`. In PowerShell, use `$env:IA_EVIDENCE_DIR = '<evidence-root>'` before starting the API. For Docker, use a read-only bind mount and set the value to the corresponding container path. The app uses the complete archive months before `IA_EVIDENCE_END`, which defaults to 1 March 2025 UTC.

Open **Data health** to see coverage and **Evidence** to browse imported markets and queue the fixed full-history 4h or 1d replay. **Start paper logging** enables prospective tracking for the displayed continuous market and interval. Replay and catch-up add zero to the forward clock. The live chart and live paper logging require an enabled feed. See the [seed and acceptance steps](docs/phases/phase-11-full-history.md#verified-input-and-replay).

## 5-minute quickstart

Pick one. Both give you the same app at http://localhost:3000 with no keys and no paid services. The first start
needs internet (npm, Python packages or Docker images, and the exchange feeds).

Replace `<your repository URL>` below with the address of this repository.

### Option A: Docker

Prerequisite: Docker Desktop, or Docker Engine with Compose v2.24 or newer. Nothing else.

```bash
git clone <your repository URL> insightaxis
cd insightaxis
docker compose up --build
```

To enable replay and backtest provenance in Docker, set `IA_CODE_COMMIT` in `.env` to the full SHA of the checked-out revision from `git rev-parse HEAD`. Update it when rebuilding from a different revision.

The first build takes several minutes. When it is done, open http://localhost:3000. The API answers at http://localhost:8000/health.
Stop with Ctrl+C, restart later with `docker compose up`. Remove everything with `docker compose down -v` (this also deletes cached history and saved settings).

- **Only this machine can reach it.** `docker-compose.yml` publishes `127.0.0.1:8000` and `127.0.0.1:3000`, never `0.0.0.0` (a test checks this).
- **One checkout per machine.** `docker-compose.yml` fixes the project name to `insightaxis`, so a second copy of the repository shares the first copy's containers, images and volumes, and `docker compose down -v` in either one deletes the other's data. Use a different `-p <name>` if you really want two.
- Candle history, the database and your encrypted provider keys live in the `ia-data` volume. A random access token is shared with the web container through the `ia-secrets` volume.
- Optional: copy `.env.example` to `.env` and set `IA_MASTER_SECRET` (a generation command is in the file) so saved keys are encrypted with a secret that is not stored next to them. Settings > AI models shows a banner until you do.

### Option B: no Docker

Prerequisites: Node.js 24 LTS and [uv](https://docs.astral.sh/uv/getting-started/installation/).
The development tools also support Node.js 22.12+ on the 22 release line and Node.js 26 or newer.
uv installs Python 3.13 for you; you do not need Python. Works on Windows (PowerShell), macOS and Linux.

```bash
git clone <your repository URL> insightaxis
cd insightaxis
npm run dev
```

The first run installs the npm and Python dependencies (a few minutes), then starts the API on 127.0.0.1:8000 (auto-reload) and the web app on
127.0.0.1:3000. Ctrl+C stops both. Everything it stores (candle history, database, keys, access token) is in `./data`, which is git-ignored.
The first page load compiles the app and can take 20 to 30 seconds.

Production build without Docker, in two terminals:

```bash
npm run build
npm run start:api      # terminal 1: the API on 127.0.0.1:8000
npm start              # terminal 2: the web app on 127.0.0.1:3000
```

### First steps

1. Open http://localhost:3000. The chart streams live BTC/USDT from Binance. If your network blocks Binance, pick another venue in the watchlist (Coinbase, Bybit, or Gate xStocks).
2. Press **Analyze** (right panel). With no AI model set up, the verdict is built from the engines alone and says so.
3. Optional: **AI models** in the top bar. Add a provider with your own key, press **Test connection**, and the verdict is then written by that model (still using only the engines' numbers).

### If something does not start

- `uv` or `node` not found: install them (links above) and open a new terminal.
- Port 3000 or 8000 already in use: stop whatever uses it, or run `docker compose down` if the other option is still running.
- A white page for 30 seconds on the first no-Docker visit is the development compile; wait.
- Data looks stale or an exchange is unreachable: the badge next to the symbol says so; nothing is invented.

## Using it

- **Ctrl/Cmd+K** (or `/`) opens symbol search: try `ETH`, `AAPL`, `EURUSD`, `gold`, `^NSEI`.
  Enter opens a symbol; Alt+Enter adds it to the watchlist.
- Scroll left on the chart to load older history. Keyboard on the chart: arrows pan, `+`/`-` zoom,
  Home returns to the live edge.
- `?bars=100000` in the URL preloads 100k bars (the first load fetches them from the exchange;
  later loads come from the local cache).

## Large histories: what to expect

The chart loads **2,000 bars** by default, newest first; scrolling left pages in 5,000 more at a time. That default is what the 100 ms
tick-to-pixel goal is measured against. `?bars=N` preloads more (hard cap 250,000 bars).

Measured on one laptop (Core i5-1235U, 8 GB, Edge headless, Docker stack), BTC/USDT 1m:

| Bars loaded | Pan near the live edge | Pan far back / zoom all the way out | Tick-to-pixel p95 |
| --- | --- | --- | --- |
| 2,000 (default) | 60 fps | not an issue | **24 ms** (p50 15 ms, n=404, nothing else running) |
| 20,000 | 49 to 60 fps | 10 to 22 fps in two runs | 118 ms and 410 ms |
| 100,000 | 53 to 58 fps | 38 to 51 fps, single frames up to 1.7 s | 142 ms and 160 ms |

- **Practical limit:** keep the default (or a few thousand bars) while watching live prices. Load 20,000 or more to review history, not to
  trade on live ticks, and expect jerky far-back pans and zoom-outs. I did not test above 100,000; 250,000 is only a safety cap.
- Loading 100,000 bars the first time took about 50 seconds (fetched from the exchange, then cached in DuckDB); loading them again took about 12 seconds.
- I could not explain why the 20,000-bar runs were slower than the 100,000-bar runs. Numbers vary a lot between runs on this machine, so read the table as a range, not a promise.
- Benchmark: `node scripts/e2e/bench.mjs 100000`. Standalone latency: `node scripts/e2e/latency.mjs` with nothing else running.

## Tests

```bash
npm test                          # every workspace's unit tests, then the API tests (Vitest + pytest)
IA_LIVE_TESTS=1 npm run test:api  # also calls Binance, Bybit, Coinbase and Yahoo (needs internet)
```

The browser suites need a running stack (Docker or `npm run dev`) and use the Edge installed on your machine
(`IA_BROWSER=chrome` for Chrome). No browser is downloaded.

```bash
node scripts/e2e/smoke.mjs      # Phases 1 and 2: live feeds, search, reconnect, Atlas, mobile (also `npm run e2e`)
node scripts/e2e/phase3.mjs     # indicators and drawings
node scripts/e2e/phase4.mjs     # structure and pattern layers
node scripts/e2e/phase5.mjs     # volume delta, CVD, order-book imbalance, Elliott Wave
node scripts/e2e/phase6.mjs     # analyst verdict and AI settings, against a mock provider (Docker stack)
node scripts/e2e/phase7.mjs     # ledger, backtest, alerts (Docker stack)
node scripts/e2e/phase8.mjs     # access protection, accessibility (axe-core), touch, page performance (Docker stack)
node scripts/e2e/latency.mjs    # standalone tick-to-pixel latency: run with nothing else going on
node scripts/e2e/bench.mjs 100000   # 100k-candle benchmark
```

Phases 6 to 8 read the API access token from `IA_API_TOKEN`, `data/api.token`, or the running `insightaxis-api-1` container. Screenshots and
JSON reports go to `artifacts/e2e/`. The browser suites write verdicts and alerts into the stack's database; use a throwaway stack
(`docker compose down -v` afterwards) if you want an empty ledger.

## How it fits together

```
Browser Web Worker ──wss──► Binance / Bybit public WebSockets          (direct)
        │          ──ws───► InsightAxis relay ──ccxt.pro──► Coinbase, Binance perps   (relay)
        │                                     ──ccxt.pro──► Gate xStocks             (relay)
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

InsightAxis uses a dark palette, an interactive monochrome bull in the Atlas, and ambient motion around the workspace. Charts default to white and graphite candles, with a classic green and red mode in the chart toolbar.

## Licenses and disclaimer

See [LICENSES.md](LICENSES.md). Yahoo Finance data is for personal use only and must not be used in public deployments. InsightAxis is for
information and research. It is not investment advice, and it does not place trades.
