# InsightAxis project status

## Current release

- Planner includes a [synthetic daily replay](README.md#run-the-replay) with two adjacent decisions from the frozen engine fixture. The replay works without FastAPI. Market analysis and position sizing need the full workspace.
- The Dashboard, Markets, market details, and Trading watchlist share streaming Binance quotes for Bitcoin, Ethereum, gold, and silver. Market cards label their last available source and timestamp.
- Trading uses one price chart with volume overlaid. Chart settings control indicators, patterns, drawings, and export. Bar Replay replaces the chart while selected.
- The workspace has a shared starfield, particle entrances, dual-font page headlines, and automatic 3D on the Dashboard. Reduced-motion preferences apply across the interface.
- Research routes expose saved analysis, replay, backtests, and forward paper observation. **Edge status is Unvalidated.** [Evidence report](docs/EVIDENCE.md)
- Local, demo, and private-host modes have distinct data and access boundaries. [Deployment](docs/DEPLOYMENT.md)

## Verification ledger

### Planner replay

The [example tests](apps/web/src/server/planner-example.test.ts) verify both decisions, the two 48-candle windows and the minimum history requirement. At candle 280 the stop clears the distance requirement, but the first target offers 0.84R against a 1.00R minimum. The [browser check](scripts/security/planner.mjs) verifies that explanation, keyboard selection and the selected button's text color on hover. It intercepts market requests to check refusal, retry and stale results.

| Check | Command | Local result |
| --- | --- | --- |
| Web and analyst integration | `npm test --workspace @insightaxis/web` | 234 tests passed |
| Standalone web app | `npm run build` then `npm start` | Planner served the fixture without a market connection |
| Planner in Edge | `node scripts/security/planner.mjs` | Passed on port 3000 |
| All JavaScript workspaces | `npm run test --workspaces --if-present` | 563 tests passed, including the 234 web tests |

### Earlier workspace checks

The workspace checks below were run for [the streaming-quote and motion revision](https://github.com/suiee8/InsightAxis/commit/db70439a178ee9b462b86e12699a1bfb269dc78e). The documentation cleanup has its own local path and file-scope checks.

| Check | Command | Coverage | Result |
| --- | --- | --- | --- |
| Production build | `npm run build` | Web source, Next.js configuration, route generation | Passed |
| TypeScript | `npm run typecheck` | Web and TypeScript packages | Passed |
| Web tests | `npm test --workspace @insightaxis/web` | Web and market feed tests | 153 passed |
| Lint | `npm run lint` | Web code, design tokens, Python source | Passed with two existing warnings |
| Browser smoke | `npm run e2e` | Desktop and mobile market navigation, chart mode, quote direction and recovery, and planner journal | Passed with real candle history required |
| Responsive and accessibility audit | `npm run e2e:design` | Routes at 1440, 768, and 390 CSS pixels | 66 cases passed |
| Binance quote flow | Browser check with REST quote responses withheld | Dashboard, Markets, Trading watchlist, and gold detail | Exchange ticks continued updating the displayed prices |

The API suite recorded 395 passes and 5 skips during the [workspace redesign](https://github.com/suiee8/InsightAxis/commit/92578018b2b643af5b566655e9a604b6bae6eee5). That run used a CPU-check override. The locked Windows dependencies now include the Polars compatibility runtime.

## Dashboard animation verification

The starfield and the denser title burst are included in the first page render and animate via CSS transforms and opacity. During page transitions, particles converge on the rendered heading letters. The bull renders in a worker where canvas transfer is supported. It loads the prefiltered studio lighting and warms the shaders before fading in. Regenerate the lighting asset with `node scripts/bake-bull-lighting.mjs`.

Run `node scripts/e2e/dashboard-motion.mjs` against the running app to check the first-render particles, letter formation on navigation and browser Back, reduced motion, ongoing star motion, worker rendering, and the 3D fallback. The browser checks cover desktop and mobile layouts at 1440 and 390 CSS pixels.

The production build and motion test passed with the restored letter formation. The test observed it when switching between Markets, Evidence, and Backtests and when returning with the Back button at both widths.

The production motion test saw the burst on the same frame as the heading at both widths. Its longest frame gaps during worker startup were 32 ms at 1440 px and 17 ms at 390 px in headless Edge. The production build, all 153 web tests, and the desktop and mobile market smoke tests passed. The Dashboard audit reported zero accessibility violations or horizontal overflow at 1440, 768, and 390 px. Web lint reported two existing warnings.

## Hosted verification

Hosted HTTPS, a real Google sign-in, and delivery through configured notification clients require checks against the target deployment. [Deployment checklist](docs/DEPLOYMENT.md#api-boundaries-and-checks)

## Historical records

UI baselines and superseded test runners are available in Git history. [Synthetic site audit](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/SITE-AUDIT.md) · [Real-data Phase 20 audit](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/SITE-AUDIT-2.md) · [Design screenshots](https://github.com/suiee8/InsightAxis/tree/92578018b2b643af5b566655e9a604b6bae6eee5/docs/design-system)

Research protocols, data receipts, and published results are documented separately. [Evidence report](docs/EVIDENCE.md) · [Phase reports](docs/phases/)
