# InsightAxis

Real-time charts for any asset, plus an analyst agent whose every number comes from a
deterministic tool. Crypto first; stocks, forex and commodities follow. Zero cost by default:
no paid services and no API keys are needed to run it.

**Status: Phase 1 of 8.** Working today: the InsightAxis shell (Dashboard, Atlas, Collection),
live Binance spot candles streamed straight from the exchange into your browser, a multi-pane
chart (price + HMA 21, volume, RSI 14, MACD 12/26/9) computed incrementally in a Web Worker,
and a FastAPI backend serving history. See [docs/phases/phase-1.md](docs/phases/phase-1.md) for
what is verified and what is not.

## 5-minute quickstart

### Option A: Docker

Prerequisite: Docker Desktop (or Docker Engine with Compose v2.24+).

```bash
git clone <this repo> insightaxis && cd insightaxis
docker compose up --build
```

Open http://localhost:3000. The API is at http://localhost:8000/health.
Both ports bind to 127.0.0.1 only.

### Option B: no Docker

Prerequisites: Node.js 20.9+ (24 recommended) and [uv](https://docs.astral.sh/uv/getting-started/installation/).
uv installs Python 3.13 automatically; you do not need Python preinstalled.

```bash
git clone <this repo> insightaxis && cd insightaxis
npm run dev
```

The first run installs npm and Python dependencies, then starts the API on :8000 (auto-reload)
and the web app on :3000. Ctrl+C stops both.

Production build without Docker: `npm run build && npm start`.

## Tests

```bash
npm test                         # indicator + live-bar unit tests (Vitest) and API tests (pytest)
IA_LIVE_TESTS=1 npm run test:api # also calls the real Binance REST API
npm run e2e                      # browser smoke test against a running stack (uses installed Edge; IA_BROWSER=chrome for Chrome)
```

`npm run e2e` checks that live prices come from the exchange WebSocket (not the API), that
tick-to-pixel latency is under 100 ms, pan frame times, the Motion toggle, the Atlas 3D stage
and the mobile layout. It writes screenshots and `report.json` to `artifacts/e2e/`.

## How it fits together

```
Browser ──wss──► Binance public WebSocket (aggTrade + kline + miniTicker)
   │               └─ Web Worker: merges trades into the forming bar, updates indicators in O(1)
   │                    └─ main thread: Lightweight Charts draws the update in the next frame
   └──https──► InsightAxis API (FastAPI) ── ccxt REST ──► exchange history
```

Live prices never pass through the backend unless a venue cannot be reached from the browser;
the backend relay is a fallback (Phase 2). Details: [docs/architecture.md](docs/architecture.md).

## Configuration

Everything works without configuration. To override defaults, copy `.env.example` to `.env`.
`NEXT_PUBLIC_*` values are public (they are compiled into the browser bundle); never put a
secret in them. From Phase 6, API keys for the analyst's LLM providers are entered in
Settings > AI Models and stored encrypted on the server, never in the browser.

## Design

The interface uses the Crystal Observatory design system: pure black, monochrome, crystalline
3D specimens, the template's type scale, spacing, easing, Motion toggle and skip link. 3D and
ambient effects stay out of the chart canvas. The one intentional deviation: candles default to
luminous white (up) and graphite (down) with one cool accent for overlays, and a one-click
classic green/red mode.

## Licenses and disclaimer

See [LICENSES.md](LICENSES.md). InsightAxis is for information and research. It is not
investment advice, and it does not place trades.
