# InsightAxis

## Final research result | No call

InsightAxis is a charting and research tool. **None of the 16 frozen BTC and ETH tests passed any of the five gates.** Ten mean returns were negative after costs, four were positive without a positive lower confidence bound, and two had no priced calls. All 949 historical slots remain in the multiplicity correction. This result does not establish that an edge is impossible.

[Phase 6 report](research/phase6/InsightAxis-Phase6.pdf) · [All results and reproduction](research/phase6/HANDOVER.md) · [Cost and power screen](research/phase6/screen/REPORT.md) · [Paper protocol](research/phase6/forward/PLAN.md)

The Phase 6 rule search is closed. The frozen 12-month paper observation has no early promotion. Missing or stale data withholds the live verdict. Earlier examples below illustrate the simulator only.

The separate [multi-timeframe forecasting experiment](research/quant/README.md) reuses 2020–2024 development data. Its walk-forward comparison found no consistent advantage over the original EMA simulator. It does not change the Phase 6 result or feed the live verdict.

The [follow-up ablations and twelve-asset refit](research/quant/STUDY.md) isolate the effects of turnover, signal quality and sizing, and extend the replay through February 2025. The pooled model remained below the matched EMA on both instruments over the full comparison.

The [funding-aware EMA comparison](research/quant/FUNDED.md) uses ML only to skip or downsize EMA trades. The combined rule reduced drawdowns on BTC and ETH, improved ETH returns and gave up some BTC return. It remains an offline experiment.

The [frozen BTC and ETH replay](research/quant/frozen/REPORT.md) holds the February 2025 model fixed through December 2026. BTC sizing and ETH filtering with sizing both reduced losses versus standalone EMA. Each still lost over half of starting equity. The replay supplies historical development evidence only.

## Charting and replay

[Open live markets](https://insightaxis.vercel.app/) · [Trading chart](https://insightaxis.vercel.app/trading) · [Planner](https://insightaxis.vercel.app/planner)

The public site streams Binance trades and candles for [Bitcoin](https://insightaxis.vercel.app/trading?market=btc), [Ethereum](https://insightaxis.vercel.app/trading?market=eth), [gold](https://insightaxis.vercel.app/trading?market=gold) and [silver](https://insightaxis.vercel.app/trading?market=silver). BTC and ETH open on USDT spot pairs. Gold and silver use USDT perpetual contracts. Each quote shows its time in UTC. On phones, open **Watchlist** to switch markets.

**Streaming** means the chart has received a recent exchange event for the selected market and interval. **5s refresh** means the chart is using periodic candle requests. **Stale** means the last price may be out of date. Analysis and replay use completed candles.

InsightAxis helps market researchers replay closed candles, inspect why a trading plan appears or disappears, and journal simulated trades for Bitcoin, Ethereum, gold and silver.

**[Try the two-candle replay](#run-the-replay).** The synthetic price rises from 112.08 to 113.84, yet the engine changes its verdict from **Long** to **No Trade**. The first target drops below the minimum reward of 1 unit per unit of risk (1R).

![Planner comparing the previous and next synthetic closes](docs/screenshots/planner.png)

Select **Previous close** or **Next close** to update the chart and explanation. The table keeps both decisions visible.

## Run the replay

Use a Git checkout, Node.js 24 and npm. From the repository root, install the locked dependencies and start the Next.js web app. Installation needs network access.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm start
```

Open [Planner](http://127.0.0.1:3000/planner). Switch between **Candle 279** and **Candle 280**. The chart shows the last 48 candles available at each decision. The engine sees the full history up to that close.

| Daily close | Verdict | Entry | Stop | First target |
| --- | --- | ---: | ---: | ---: |
| 279 · 112.08 | Long | 112.08 | 108.78 | 116.72 |
| 280 · 113.84 | No Trade | — | — | — |

Levels are rounded to two decimals. Each row evaluates a fresh setup. The second decision says nothing about whether the first plan filled or how it ended. These are [synthetic test candles](apps/web/src/server/fixtures/engine-golden-candles.json). **All plans are unvalidated.** Confidence describes the engine's evidence, not a measured win probability.

### Why a higher close can rule out a plan

Both closes show an evidence balance of **0.82**, above the [engine's threshold](packages/agent/src/engineVerdict.ts) of 0.25 for a long lean. The [plan builder](packages/agent/src/plans.ts) checks two more conditions.

- **Stop distance** stays at 1.50 times the average true range (ATR) on both candles, above the 0.50 ATR minimum.
- **Reward at the first target** falls from 1.41R to **0.84R**. Candle 280 fails the 1.00R minimum even though the directional evidence still points up.

The [Planner example](apps/web/src/server/planner-example.ts) runs the same [analyst](packages/agent/src/analyze.ts) twice with no language model. It slices the candles **before** computing indicators and sets the clock to each close. The server caches the two results. Switching candles makes no analysis request and saves nothing to the ledger.

- [Planner regression test](apps/web/src/server/planner-example.test.ts) checks both decisions, the chart windows and rejection of insufficient history.
- [Full replay test](apps/web/src/server/engine-golden.test.ts) checks 161 decisions on the same 280 candles after the 120-bar warm-up. It compares a digest of the entire sequence, including the 81 plans. This catches changes in behavior. It does not evaluate profitability.
- [Multi-timeframe replay](packages/agent/src/replay.ts) drops incomplete buckets when rebuilding longer intervals. That prevents future data entering a decision but leaves less history for slow indicators. [Replay tests](packages/agent/test/replay.test.ts) cover missing bars, forming candles and consistency when later data arrives.

## Run the full workspace

Stop the web-only server with Ctrl+C. Install [uv](https://docs.astral.sh/uv/) for the FastAPI service. The [Python project](apps/api/pyproject.toml) supports Python 3.12 and 3.13. From the repository root run

```sh
npm run preview
```

The launcher installs missing web dependencies, syncs the locked Python environment, builds the web app and starts both services. Use the URLs it prints if the default ports are occupied. Check [API health](http://127.0.0.1:8000/health) and open the [dashboard](http://127.0.0.1:3000/). Use `npm run dev` for hot reload.

Local mode needs no sign-in or exchange keys. It starts background paper workers and requests public market data. A fresh install has no prior paper history. Cache and ledger files live under the ignored `data/` directory by default. Keep local mode on loopback. See [deployment modes](docs/DEPLOYMENT.md) before hosting.

**Getting a 503 about run provenance?** Historical replay and backtests [record the source revision](apps/api/src/insightaxis_api/provenance.py). A ZIP download lacks Git metadata. Use a clone or supply the actual 40-character source commit in `IA_CODE_COMMIT` when running an exported revision.

1. **Find a market.** Press `/` to search or open Markets. Trading supports BTC and ETH spot plus BTC, ETH, gold and silver USDT perpetuals on Binance. Metals prices refer to contracts. Use `?` for shortcuts.
2. **Inspect a setup.** Open Trading, choose a perpetual, wait for the refresh and select **Analyze**. Inspect the chart levels or the reasons the engine withheld a plan. [Plan quality and evidence](docs/PHASE27.md) are separate. A stale feed can block analysis. Check Status and [data fallbacks](docs/providers.md) before retrying.
3. **Keep a record.** In Planner, analyze a market and save a plan with a note when available. That journal stays in your browser. Trading's **Paper-trade this plan** records an eligible simulation in the local service. Neither submits an exchange order.
4. **Review outcomes.** Learning tracks paper observations and promotion checks. Evidence and Backtests support historical work. See [forward review](docs/architecture.md#forward-review), [paper studies](docs/QUANT-PAPER.md) and [verified archive setup](docs/phases/phase-11-full-history.md#verified-input-and-replay) for `IA_EVIDENCE_DIR`.

Optional AI providers can explain engine output and may incur charges. Keep keys server-side. See [example configuration](.env.example), Settings and [provider review controls](docs/LEARNING-DESIGN.md#operating-the-learning-loop).

<details>
<summary>Dashboard and mobile settings</summary>

![Dashboard with four demonstration quotes](docs/screenshots/dashboard.png)

<img src="docs/screenshots/settings.png" width="390" alt="Mobile settings with the workspace tour and release information" />
</details>

## Verify locally

```sh
npm test --workspace @insightaxis/web -- planner-example.test.ts engine-golden.test.ts
npm run typecheck
npm run lint
npm test
```

The full checks require uv. With the web server running on port 3000 and Edge installed on Windows, `node scripts/security/planner.mjs` tests the replay, a refused request, retry and stale selection handling. It intercepts live analysis. On other platforms the script uses Playwright Chromium. The full workspace also has [navigation](scripts/e2e/market-navigation.mjs) and [responsive accessibility](scripts/e2e/phase21-visual-audit.mjs) checks.

## Further reading

| Question | Start here |
| --- | --- |
| How do the browser, analyst and API fit together? | [Architecture](docs/architecture.md) · [Capabilities](docs/CAPABILITIES.md) · [Design system](docs/DESIGN-SYSTEM.md) |
| What has been evaluated? | [Evidence](docs/EVIDENCE.md) · [Model coverage](docs/MODEL-COVERAGE.md) · [Model results](docs/MODEL-REPORT.md) · [Pricing and fills](docs/PRICE-REPLAY.md) |
| How does paper research run? | [Windows operations](docs/PHASE28.md) · [Adaptive recommendations](docs/ADAPTIVE-LEARNING.md) · [Interval recovery](docs/INTERVAL-RECOVERY.md) · [Alternate sources](docs/ALTERNATE-SOURCES.md) |
| How can I inspect a change? | [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) · [Verification ledger](PROGRESS.md#verification-ledger) · [Performance](docs/PERFORMANCE.md) · [Contributing](CONTRIBUTING.md) |
| Where are the publication terms? | [Security policy](SECURITY.md) · [Project license](LICENSE) · [Dependency and data notices](LICENSES.md) |
