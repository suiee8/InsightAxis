# InsightAxis project status

## Current release

- The Dashboard, Markets, market details, and Trading watchlist share streaming Binance quotes for Bitcoin, Ethereum, gold, and silver. Market cards label their last available source and timestamp.
- Trading uses one price chart with volume overlaid. Chart settings control indicators, patterns, drawings, and export. Bar Replay replaces the chart while selected.
- The workspace has a shared starfield, particle entrances, dual-font page headlines, and automatic 3D on the Dashboard. Reduced-motion preferences apply across the interface.
- Research routes expose saved analysis, replay, backtests, and forward paper observation. **Edge status is Unvalidated.** [Evidence report](docs/EVIDENCE.md)
- Local, demo, and private-host modes have distinct data and access boundaries. [Deployment](docs/DEPLOYMENT.md)

## Verification ledger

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

The API suite recorded 395 passes and 5 skips during the [workspace redesign](https://github.com/suiee8/InsightAxis/commit/92578018b2b643af5b566655e9a604b6bae6eee5). The run used `POLARS_SKIP_CPU_CHECK=1` for a Windows Polars startup issue.

## Dashboard animation verification

A headless Edge profile at 1440 and 390 CSS pixels recorded zero starfield canvas fills during steady-state motion and pointer movement. The previous background issued about 39,000 and 10,000 fills respectively during the same sample. The star layers drift on the compositor, the title burst draws within its own bounds, and the bull fades in after its first rendered frame.

The production build and 153 web tests passed. Web lint reported two existing warnings. The browser smoke test passed at both widths with real candle history required and checked that the starfield starts and stops when the reduced-motion preference changes. The Dashboard audit passed at 1440, 768, and 390 CSS pixels with zero accessibility violations or horizontal overflow.

## Hosted verification

Hosted HTTPS, a real Google sign-in, and delivery through configured notification clients require checks against the target deployment. [Deployment checklist](docs/DEPLOYMENT.md#api-boundaries-and-checks)

## Historical records

UI baselines and superseded test runners are available in Git history. [Synthetic site audit](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/SITE-AUDIT.md) · [Real-data Phase 20 audit](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/SITE-AUDIT-2.md) · [Design screenshots](https://github.com/suiee8/InsightAxis/tree/92578018b2b643af5b566655e9a604b6bae6eee5/docs/design-system)

Research protocols, data receipts, and published results are documented separately. [Evidence report](docs/EVIDENCE.md) · [Phase reports](docs/phases/)
