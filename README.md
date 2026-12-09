# InsightAxis

InsightAxis is a local-first market charting and technical-analysis app. It combines live exchange charts, deterministic indicators and pattern analysis, a verdict ledger, paper tracking, and a browser for historical evidence. An optional AI provider can explain a verdict grounded in the engine output.

The current interface uses a monochrome Crystal Observatory design. The Dashboard presents the specimen experience; Atlas combines the specimen archive with the live-market atlas and keeps the existing BullStage visualization. Trading, Evidence, Collection, Backtest and the other workspace routes remain available.

The active workspace covers Bitcoin and Ethereum on Binance USDT spot, and gold and silver on Binance USDT perpetuals. The metals prices are contract quotes. Their funding and risk differ from spot metals. Older market names in the evidence archive describe earlier programs.

**No strategy shows a validated trading edge.** See the [evidence report](docs/EVIDENCE.md) and [four-asset calibration results](docs/FOUR-ASSET-CALIBRATION-RESULTS.md).

## Service status and hosting

The dashboard uses exchange quotes and the last published statistics. Open **Status** to see candle freshness, archive coverage, alerts and the statistics publication time. Demo snapshots are prominently labelled. Private hosting uses Google sign-in and an email allow-list.

See the [deployment guide](docs/DEPLOYMENT.md) before exposing the app over HTTPS. For the measured UI and release limits, see [the Phase 20 re-audit](docs/SITE-AUDIT-2.md).

## Run locally without Docker

Install Node.js 24 LTS, npm and [uv](https://docs.astral.sh/uv/). Then run the following.

```sh
git clone https://github.com/suiee8/InsightAxis.git
cd InsightAxis
npm run dev
```

The first launch installs the locked dependencies. Open the [InsightAxis Dashboard](http://localhost:3000) for the project overview or [Trading](http://localhost:3000/trading) for charts and analysis. The dev launcher prints the actual web and API URLs if the default ports are occupied. API health is normally available at [localhost:8000/health](http://localhost:8000/health). The app keeps its cache and ledger under the ignored `data/` directory. Stop the two services with Ctrl+C.

The four Binance feeds use public market endpoints and require no exchange credentials. The app reports a stale or unavailable feed when live events stop. For an existing verified Binance archive, set `IA_EVIDENCE_DIR` to its root. See the [archive setup](docs/phases/phase-11-full-history.md#verified-input-and-replay) and [live checklist](docs/LIVE-ACCEPTANCE.md).

On a fresh checkout, `npm run typecheck` runs `next typegen` before `tsc --noEmit` in the web workspace so route types are available before TypeScript checks.

## Optional AI keys

Open **AI Models**, add your provider and paste your own key there. Alternatively, copy `.env.example` to a local `.env`, set the corresponding provider variable, and import it from the AI Models page. Keep `.env`, the app data directory and the API token private. The repository includes no real API credentials. The default analysis uses the deterministic engine and makes no paid AI calls.

## Project documentation

| Topic | Guide |
| --- | --- |
| Current status and remaining release checks | [Project progress](PROGRESS.md) |
| Active visual design and motion | [Design system](docs/DESIGN-SYSTEM.md) |
| Local, read-only demo and private-host setup | [Deployment](docs/DEPLOYMENT.md) |
| Supported instruments and quote sources | [Market data providers](docs/providers.md) |
| Modules, services and data flow | [Architecture](docs/architecture.md) |
| Replays, paper tracking and research limitations | [Evidence](docs/EVIDENCE.md) |
| Live feed and paper logging checks | [Local acceptance checklist](docs/LIVE-ACCEPTANCE.md) |
| Security and reporting | [Security policy](SECURITY.md) |
| Code, dependencies and data terms | [Licences](LICENSES.md) |

## Evidence and limitations

A fresh install has no imported archive history or recorded paper outcomes. Evidence and Collection display saved replay and paper results when the local statistics publisher is configured. Archived numbers describe their original symbols, windows and costs. The app is for charting and research, and provides no financial advice.

Project code uses the [MIT license](LICENSE). Third-party packages and market data have separate terms. [Licences and data notices](LICENSES.md)
