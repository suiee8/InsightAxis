# InsightAxis

[Release notes](docs/RELEASE-NOTES.md) | [Changes](CHANGELOG.md) | [Performance](docs/PERFORMANCE.md) | [Contributing](CONTRIBUTING.md) | [Security](SECURITY.md) | [MIT license](LICENSE)

Start with **Take a tour** on the dashboard. Use **/** to find a market and
**?** for keyboard help. Open **Settings** for chart time, alerts, optional
providers and privacy controls. The public demo is read-only.

![InsightAxis dashboard with four synthetic market quotes](docs/screenshots/dashboard.png)

<details>
<summary>Mobile settings preview</summary>

<img src="docs/screenshots/settings.png" width="390" alt="Mobile settings with the workspace tour and release information" />
</details>

These screenshots use demonstration values. They show no live prices, account
details or published research results.

[Autonomous paper research on Windows](docs/PHASE28.md) covers installation, health checks, recovery, and the latest [44 Analyze results](docs/phase28-verification.json).

InsightAxis is a local-first market charting and research workspace for BTC and ETH spot and BTC, ETH, gold and silver USDT perpetuals on Binance. It combines exchange charts, deterministic technical analysis, historical replay, and paper trading. Optional AI providers explain results grounded in the analysis engine's output.

Open Trading, select a **USDT perpetual** and click **Analyze** after the background refresh. [Phase 27](docs/PHASE27.md) separates structural plan quality from evidence of an edge across 11 intervals. [Available features](docs/CAPABILITIES.md) include discretionary paper plans on 1h, 4h and 1d for crypto and 4h and 1d for metals when checks pass. **Paper-trade this plan** creates a tier-labelled simulation. All current plans remain unvalidated. No policy is evidence-qualified.

[Development coverage](docs/MODEL-COVERAGE.md) · [Model results](docs/MODEL-REPORT.md) · [Phase 24 verification](docs/PHASE24-ACCEPTANCE.md) · [Corrected pricing and fill audit](docs/PRICE-REPLAY.md) · [Interval recovery](docs/INTERVAL-RECOVERY.md) | [Alternate sources](docs/ALTERNATE-SOURCES.md) · [Phase 25 timeframe evidence](docs/PHASE25.md) · [Analyze rejection audit](docs/ANALYZE-BLOCKERS.md)

**Edge status is Unvalidated.** InsightAxis supports research and paper trading. [Evidence report](docs/EVIDENCE.md) · [Four-asset calibration results](docs/FOUR-ASSET-CALIBRATION-RESULTS.md)

## Run locally without Docker

Install Node.js 24 with npm and [uv](https://docs.astral.sh/uv/). Then clone the repository and start the stack.

```sh
git clone https://github.com/suiee8/InsightAxis.git
cd InsightAxis
npm run preview
```

The preview launcher installs the locked dependencies on first use, builds the production web app on every start, and prints the web and API URLs. The default addresses are the [Dashboard](http://127.0.0.1:3000/) and [API health](http://127.0.0.1:8000/health). Stop both services with Ctrl+C. Use `npm run dev` when editing code with hot reload. The app stores its local cache and ledger under the ignored `data/` directory unless you configure another path.

## Workspace

| Page | What you can do |
| --- | --- |
| [Dashboard](http://localhost:3000/) | Track current quotes, paper observations, and project status alongside the 3D bull. |
| [Trading](http://localhost:3000/trading) | Use one price chart with volume, optional indicators, drawings, bar replay, and analyst verdicts. |
| [Markets](http://localhost:3000/atlas) | Open instrument detail pages and jump directly to their charts. |
| [Evidence](http://localhost:3000/evidence) and [Backtests](http://localhost:3000/backtest) | Review archive coverage, replay results, forward observations, and simulated strategy runs. |
| [Planner](http://localhost:3000/planner) and [Collection](http://localhost:3000/collection) | Size simulated positions, keep a browser journal, and review saved research. |
| [Status](http://localhost:3000/status), [Alerts](http://localhost:3000/alerts), and [Settings](http://localhost:3000/settings/ai) | Check data freshness, configure notifications, and manage optional AI providers. |

Current quotes stream from public Binance feeds and animate in the direction of the last price change. A quote can fall back to a REST snapshot or a timestamped stored close during an interruption. Saved entries and replay prices represent their recorded observations. The metals quotes are perpetual-contract prices. [Market data and fallback behavior](docs/providers.md)

Use **Analyze** to record the engine's inputs and verdict. Open **Learning** from the analyst panel to browse dossiers, inspect outcomes and post-mortems, and see the evidence available for offline calibration. [Analysis and feedback](docs/architecture.md#forward-review)

See [Adaptive recommendations](docs/ADAPTIVE-LEARNING.md) for automatic filtering, level selection, evidence requirements and rollback controls.

The local paper worker records champion and challenger decisions for BTC, ETH, gold, and silver on closed four-hour candles. The Learning page reports independent outcomes and promotion gates. Provider reviews are opt-in and start with a separate fallback order under AI Models. [Paper learning and review operations](docs/LEARNING-DESIGN.md#operating-the-learning-loop)

Analyze marks trade levels and confirmed Fibonacci swings. The Learning page also tracks quantitative paper studies on 15m, 1h, 4h and 1d. [Quantitative paper studies and public archives](docs/QUANT-PAPER.md)

## Configuration

- **Historical evidence.** Point `IA_EVIDENCE_DIR` at an existing verified Binance archive for receipt-backed replay. A fresh install starts with an empty local paper ledger. [Verified archive setup](docs/phases/phase-11-full-history.md#verified-input-and-replay)
- **Optional AI.** Open **Settings** to add and test an AI provider. The deterministic analyst works without a provider or exchange API keys. Keep credentials in server configuration and follow the names in [the environment example](.env.example).
- **Hosting.** The web app supports local use, a hash-pinned read-only demo, and private hosting with a Google sign-in allow-list. [Deployment guide](docs/DEPLOYMENT.md)

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

With the local web and API running, `npm run e2e` exercises the workspace with the installed browser. `npm run e2e:design` runs the responsive layout and accessibility audit and writes the report to `artifacts/workspace-audit/`. See [the verification ledger](PROGRESS.md#verification-ledger) for the latest results.

## Project documentation

| Topic | Guide |
| --- | --- |
| Current release and checks | [Project status](PROGRESS.md) |
| Interface, layout, and motion | [Design system](docs/DESIGN-SYSTEM.md) |
| Application and service boundaries | [Architecture](docs/architecture.md) |
| Exchange checks and paper logging | [Live acceptance checklist](docs/LIVE-ACCEPTANCE.md) |
| Reporting and access control | [Security policy](SECURITY.md) |
| Project, dependency, and data terms | [Licence notices](LICENSES.md) |
