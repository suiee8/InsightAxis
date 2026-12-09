# InsightAxis

InsightAxis is a local-first market charting and technical-analysis app. It combines live exchange charts, deterministic indicators and pattern analysis, a verdict ledger, paper tracking, and a browser for historical evidence. An optional AI provider can explain a verdict grounded in the engine output.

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

The first launch installs the locked dependencies. Open the [InsightAxis Dashboard](http://localhost:3000) for the project overview or [Trading](http://localhost:3000/trading) for charts and analysis. The API health endpoint is at [localhost:8000/health](http://localhost:8000/health). The app keeps its cache and ledger under the ignored `data/` directory. Stop the two services with Ctrl+C.

The four Binance feeds use public market endpoints and require no exchange credentials. The app reports a stale or unavailable feed when live events stop. For an existing verified Binance archive, set `IA_EVIDENCE_DIR` to its root. See the [archive setup](docs/phases/phase-11-full-history.md#verified-input-and-replay) and [live checklist](docs/LIVE-ACCEPTANCE.md).

On a fresh checkout, `npm run typecheck` runs `next typegen` before `tsc --noEmit` in the web workspace so route types are available before TypeScript checks.

## Optional AI keys

Open **AI Models**, add your provider and paste your own key there. Alternatively, copy `.env.example` to a local `.env`, set the corresponding provider variable, and import it from the AI Models page. Keep `.env`, the app data directory and the API token private. The repository includes no real API credentials. The default analysis uses the deterministic engine and makes no paid AI calls.

## Phases 9?11

- [Phase 9](docs/phases/phase-9.md) added the verdict log and chart overlays, setup replay and calibration, additional pattern studies, and configurable AI providers with cost and privacy controls.
- [Phase 10](docs/phases/phase-10-results.md) documented the preregistered benchmark and validation comparisons, archive audit, and evidence protocol.
- [Phase 11](docs/phases/phase-11.md) added verified archive replay, archive health, matched-window benchmarks, and forward paper tracking. The evidence views keep archive replay, paper outcomes, and generic backtests distinct.

## Evidence and limitations

The final holdout is sealed. The stored Phase 11 engine replay showed no demonstrated risk-adjusted outperformance against both matched benchmarks. Archive coverage, the cost and funding assumptions, correlated markets and the limits of exploratory slices are documented in the [evidence report](docs/EVIDENCE.md). A clean install starts without imported market history or live paper outcomes.

Exchange feeds can be stale, unavailable or restricted by region. Candles do not resolve intrabar price order, historical execution can differ from live execution, and a paper trade is an observation rather than a real fill. The app is for research and charting. **Not financial advice.**

The visual style takes inspiration from Facet’s Crystal Observatory. The release contains original artwork and interface styling with no assets from the template. Project code uses the [MIT license](LICENSE). Third-party packages and data have separate terms. [Licences and data notices](LICENSES.md)
