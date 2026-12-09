# Architecture

## Current runtime

The Next.js app serves the Dashboard, Trading, Atlas, Evidence and Collection. FastAPI handles market history, private storage and service status. A shared four-market registry limits user-facing inputs. The statistics publisher reads existing replay and paper records and writes snapshots consumed by the web server. See [deployment modes](DEPLOYMENT.md) for current network boundaries and [market providers](providers.md) for active transports.

## Phase 7 design record

The sections below describe the original architecture, including provider integrations that have since been retired from the active workspace.

## Repository

| Path | What |
|---|---|
| `apps/web` | Next.js 16 (App Router, Turbopack, React Compiler, Cache Components), React 19.2, Tailwind v4, Zustand, Three.js |
| `apps/api` | FastAPI on Python 3.13 (uv-managed), Pydantic v2, ccxt/ccxt.pro, yfinance, DuckDB, numpy 2, Polars, numba, TA-Lib |
| `packages/indicators` | Streaming indicators in TypeScript (worker + tests) |
| `packages/ew-engine`, `packages/agent` | Phases 5 and 6 |
| `docs/` | Architecture, providers, phase reports, change orders, design reference |
| `scripts/` | Dev runner, standalone staging, browser suite, relay probe, 100k benchmark |

## API service

| Module | Responsibility |
|---|---|
| `providers/` | `Provider` protocol; `CcxtProvider` (Binance, Bybit, Coinbase, OKX); `YahooProvider` (yfinance in worker threads, concurrency 4) |
| `store.py` | DuckDB `candles` (PK venue, symbol, tf, ts) and `coverage` (fetched ranges); Parquet export |
| `history.py` | Latest / page-back (`end`) / backfill (`since`); fills only uncovered ranges; stores only settled bars; falls back to the store (`stale`) if upstream fails |
| `search.py` | Parallel search over providers with timeouts, ranking, dedupe and a 2-minute cache |
| `clock.py` | Exchange clock offsets (three NTP-style probes per venue, lowest RTT kept, every 5 min) |
| `relay/` | `/ws/v1/live` fan-out: `TradeSource` (ccxt.pro trades → `TradeBarAssembler`, REST reconcile after each close), `PollSource` (Yahoo, sends only changes) |
| `routes.py` | `/health`, `/api/v1/{time,instrument,candles,symbols/search,quotes,derivatives,heatmap}`, `/ws/v1/live` |

Request middleware: request log → CORS (exact origins) → security headers → token bucket on
`/api/*` → gzip. The relay WebSocket checks `Origin` against the same allow-list (WebSockets
bypass CORS), caps clients (50) and streams per connection (24), validates every message with
Pydantic and rejects frames over 4 KB. Each client has a bounded queue: forming updates are
dropped first under back-pressure; if a close cannot be queued the client is disconnected.

## Live data in the browser

`MarketClient` (main thread) owns one Web Worker per tab (`lib/market/market.worker.ts`). For each
chart stream the worker:

1. fetches `/api/v1/instrument` and picks the route: `directRoute()` (Binance spot, Bybit spot
   and linear perps) or the relay;
2. subscribes first and buffers, then loads history (`/api/v1/candles`, paging back for
   `?bars=N`), seeds the assembler and indicator bank, posts a snapshot, and replays the buffer;
3. turns every source's messages into `BarEvent`s and applies them through `applyEvents()`
   (`lib/market/series.ts`), the only place that mutates the stream's bar array and
   `IndicatorBank`.

`LiveBarAssembler` merges trades and klines by a per-venue sequence: Binance uses aggregate
trade ids (kline cut = last trade id `L`), Bybit uses match time (kline cut = `timestamp`). A
forming bar is "kline + trades after the cut", so no trade is counted twice. The final kline
confirms or amends the provisional close.

`ManagedSocket` handles reconnect with backoff and full jitter, venue heartbeats (Bybit 20 s,
relay 15 s with a clock ping), the silence watchdog (stale after 6 s, reconnect after 25 s) and
browser `online`/`offline` events. After a reconnect, each affected stream backfills from its
last committed bar (`since=`) before resuming.

Watchlist quotes: Binance/Bybit spot via their ticker streams; everything else from
`/api/v1/quotes` every 15 s.

## Chart engine adapter

`ChartEngine` (`lib/chart-engine/types.ts`) isolates the dashboard from the renderer. The
Lightweight Charts 5.2.1 implementation keeps the full history in mirror arrays and hands the
chart only a window around the visible range (3,000 bars initially; margins of 600 to 20,000
bars; the whole series when more than 5,000 bars are on screen). Two Lightweight Charts
behaviors drive this design:

- every `series.update()` rebuilds the series' full point list on the next draw, so per-tick cost
  is O(bars in the series). Windowing keeps it O(window). For windows over 20,000 bars, updates
  are batched to one draw per second;
- with conflation enabled, `setVisibleLogicalRange` has no effect. Conflation is therefore off
  while a window is placed and re-enabled only for wide windows.

## Indicators and drawings (Phase 3)
`IndicatorBank` takes a list of specs (`catalog.ts` maps the picker to specs) and exposes, per
indicator, `IndicatorMeta`: outputs, how each is drawn (line, histogram, marker, hidden), pane
(price, own, none), value range, guides and the lag description. The adapter is generic over that
metadata: it creates one series per drawn output, one pane per oscillator, markers for marker
outputs and one legend row per indicator. The worker accepts `set-specs` to rebuild the bank over
stored bars without reloading history.

Drawings are `(time, price)` anchors held in `DrawingStore` (undo/redo snapshots) and drawn by one
primitive attached to the price series. `DrawingController` handles pointer and keyboard input in
the capture phase. Time to x uses a fractional bar index (`timeToLogical`), so drawings work in the
future and in the unloaded past. See `docs/phases/phase-3.md`.

## Structure and patterns (Phase 4)
`packages/patterns` holds six engines (swings, market structure, liquidity sweeps, supply/demand zones, candlestick
patterns, chart patterns) behind one `PatternSuite`. The market worker runs it over the closed bars of each stream:
`load` on every snapshot, `next` for each newly closed bar. The page receives events (`patterns` message), keeps them
in a `PatternBook`, and draws them with `PatternsPrimitive` (lines, zones, labels) and chart markers (candlestick
patterns). Events are tied to the closed bar where they became known and are never revised; a venue correction of the
last closed bar rebuilds the suite and replaces the page's events. The Phase 6 `key_levels` and `market_structure`
tools read these same events (see PROGRESS.md for the dependency gate).

## Order flow and Elliott Wave (Phase 5)
Taker-buy volume (`bv`) travels with the bar: Binance klines (raw endpoint, because ccxt drops it) -> DuckDB `candles.bv` (NULL = unknown) ->
`/api/v1/candles` `bv` -> `Bar.bv` in the worker -> `VolumeDelta` and `Cvd` indicators. Live Binance spot bars get it from the kline `V`
field and the aggregate-trade side. Order-book depth (`depth10@100ms`) is reduced in the worker to one imbalance reading; there is no history.
`packages/ew-engine` runs in the worker next to `PatternSuite`: ATR-adaptive pivots at three degrees, candidate enumeration, hard rules,
guideline scores and invalidation events. The page keeps the latest snapshot per degree and draws the best live candidate.

## Analyst agent and AI providers (Phase 6)
`packages/agent` holds the deterministic part: tools (snapshot, trend and momentum, market structure, key levels,
patterns, Elliott Wave, order flow, derivatives, macro, higher timeframe, trade plans), the analysis packet, the
validator, the engine-only verdict and the orchestrator. It runs in the Next server (`/api/analyze`), which loads candles,
funding and quotes from the API and samples the Binance spot depth stream for about two seconds.
The API (`apps/api/.../ai`) owns everything secret: provider registry, key encryption, Test connection, the fallback
chain and saved verdicts. The browser reaches it only through a path allow-list proxy (`/api/ai/*`) with an Origin check,
and the API refuses writes from foreign origins itself. Completions are not on the proxy.
```
Browser ──/api/analyze──► Next server ──REST──► API (candles, derivatives, quotes)
                              │  runs tools, builds packet, validates
                              └──/api/v1/ai/complete──► API ──decrypts key, tries chain──► provider
```
A model gets one call with the packet. It answers with JSON that refers to numbers by fact id; the renderer fills in the
text. Model-driven tool calling exists but is off unless a provider has it enabled and its tool-calling check passed.

## Ledger, backtest and alerts (Phase 7)
The API keeps verdicts, the ledger and alert rules in SQLite (`ai.sqlite`, `ledger.sqlite` in the data directory) and resolves open verdicts against its own candle history every five minutes.
The backtest engine is Python (numba kernel, Polars results). Alerts are evaluated in the Next server because the indicator, pattern and Elliott Wave engines are TypeScript:
a loop started from `instrumentation.ts` reads the enabled rules, evaluates them on fresh candles and reports fires back to the API, which stores them and delivers Web Push and Telegram.
```
Next server (alert loop) ──GET rules, candles──► API ──fired / state──► SQLite ──► feed, Web Push, Telegram
Browser ──/api/v1/ledger|backtest|alerts (allow-listed proxy)──► Next ──► API
```

## Latency measurement

- **tick→pixel**: from the WebSocket `message` event in the worker to a `requestAnimationFrame`
  callback registered after `series.update()`. Lightweight Charts draws in a rAF scheduled during
  `update()`, so this callback runs after that frame's drawing. Batched (deferred) updates and
  replayed buffers are excluded.
- **exchange→browser**: receipt time minus the exchange event time, plus the measured
  exchange-minus-browser clock offset (`venueOffsetMs` = browser→API offset + API→exchange
  offset). For relay streams the figure is relay send time → browser receipt.

## Current design and motion

The active interface uses the monochrome Crystal Observatory design. The shared shell and Dashboard use `apps/web/src/app/facet.css`; global tokens are in `design-tokens.css`, and the Atlas route adds `atlas.css`. The Dashboard presents the specimen stage, while Atlas retains both the specimen archive and the market atlas with `BullStage`. Other workspace routes remain part of the application.

`FacetMotion` mounts decorative star and formation canvases, then starts the drawing runtime after the page load and two animation frames. This avoids imperative canvas changes before the server-rendered tree has hydrated. Motion is on by default with no in-app toggle, while the system reduced-motion preference is respected. Route changes use a lightweight fade/slide rather than particle assembly. The bull visualization remains an active part of the Atlas market section.
