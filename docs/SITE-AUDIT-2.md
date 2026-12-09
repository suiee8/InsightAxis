# Phase 20 real-data site audit

**Edge status: Unvalidated.** The audit exercised the application and its data boundaries. Engine decisions, research gates and the sealed research artifacts stayed outside the audit.

The local production preview used the real Binance REST and streaming paths, the local ledger, and the existing receipt-backed evidence archive. The stats publisher ran once into an isolated local directory. The API exposed four active saved BTC/ETH replay scopes with 126, 894, 141 and 788 replay rows. It also served the 21 point-estimate rows from the existing published benchmark snapshot. The snapshot does not provide the daily return series needed to display bootstrap Sharpe intervals. The evidence service reported four series with verified receipt checksums and zero flagged receipts among those four. Recent descriptive snapshots were requested for BTC, ETH, gold and silver after the excluded calendar. No synthetic candles were used in the production audit. The separate demonstration-mode smoke test used an explicitly labelled test snapshot without quotes.

## Measurements

Lighthouse 13.7.0 measured the production Trading route on the same local API and real-data publication. The baseline is the first Phase 20 run before the chart startup changes. The original site audit used fixtures and is a separate reference.

| Metric | Target | Desktop baseline | Desktop final | Mobile baseline | Mobile final |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lighthouse performance | Desktop ≥92, mobile ≥90 | 99 | **100** | 57 | **85** |
| Total blocking time | <150 ms | 68 ms | **4 ms** | 1,214 ms | **157 ms** |
| Cumulative layout shift | <0.05 | 0.0267 | **0.0256** | 0.0223 | **0.0151** |
| Largest contentful paint | Measured | 276 ms | **260 ms** | 5,066 ms | **4,020 ms** |
| Lighthouse accessibility | Measured | 100 | **100** | 100 | **100** |

Desktop performance and both layout-shift targets passed. Mobile performance was five points below target and mobile blocking time was seven milliseconds above target after rounding. The final build emitted two raw JavaScript chunks over 250 kB. The largest was the on-demand 3D chunk at 676,561 bytes, and the next was 282,164 bytes. A screenshot run uses CSS viewport widths of 1440, 768 and 390 pixels. Lighthouse applies its own standard mobile emulation and throttling.

The Playwright and axe sweep checked 21 routes per width for 63 cases. It returned 60 expected successful responses, including the Data Health redirect, and three intentional 404 responses. It found zero scoped axe violations or horizontal document overflow, and recorded zero browser-script errors or HTTP API failures during normal loads. The skip link moved focus to the main landmark in all 60 successful route cases. Trading drew 2,001 bars at 1440 and 768 pixels and 501 at 390 pixels with subsequent history available through pagination.

Induced failures in candle history, feed settings, market search, Collection, Evidence, Alerts and AI settings all recovered through their named Retry controls. The tested loading messages were absent while the corresponding error was shown.

At 390 pixels, the motion setting persisted after reload. Search kept Tab focus inside the dialog and returned focus on Escape. Indicators and Structure and Patterns accepted keyboard input and returned focus to their triggers after closing. Chart time was selectable by keyboard, and the deferred verdict loaded after scrolling into view. The populated benchmark table scrolled by keyboard at both 390 and 768 pixels. The bundle includes a separate benchmark screenshot at each width.

Verification also covered 42 FastAPI security and ledger checks, affected frontend tests and lint, the Next.js production build with TypeScript checks, and separate demo and private-host smoke checks. The production npm dependency audit reported zero advisories.

## Before and after

The references below correspond to the backlog in [the original site audit](SITE-AUDIT.md). Route screenshots are grouped by CSS viewport width.

| Prior finding | Phase 20 outcome |
| --- | --- |
| 1. Demo data could look like live exchange data | Demo has a global banner and a hash-pinned snapshot reader. Local and private-host candles marked fixture or demo are rejected. Cached Trading bars get a timestamped badge. |
| 2. Evidence table collapsed on narrow screens | Benchmark tables have a minimum width, an overflow region and a visible swipe/scroll prompt. The populated Collection tabs also use shrinkable columns. |
| 3. Failed candle loads lacked recovery | Trading names the candle and feed-settings services and offers a retry for each. The normal real-data charts loaded at all three widths. Enabled-market search also has a retry within its dialog. |
| 4. Unvalidated status missing before analysis | Trading shows the label before analysis. Generated verdicts retain the evidence label supplied by the existing gate. Evidence presents the archived outcome without a hard-coded holdout badge. |
| 5. Ambiguous benchmark cost and uncertainty labels | Net return rows show base fee and slippage per side. Forest plot has numeric R ticks. Rankings are exploratory. Missing Sharpe intervals are disclosed with their data requirement. |
| 6. Quote, indicator and timestamp labels | Market strips show USDT, 24-hour change, source, timestamp and age at fetch. Trading quotes display USDT and reserve space for delayed responses. The chart defaults to UTC and supports local time. Some auxiliary indicators and saved views still use compact labels and timestamps. |
| 7. Missing policy and product pages | About, Privacy, Terms, Risk disclaimer and Methodology are linked from the footer. Hosted policy text still needs review by the operator. |
| 8. Missing statistics and archive next steps | Collection, Evidence and replay identify missing published scopes and link to status or replay. The audit had four active published replays. No metal strategy results were invented. |
| 9. Duplicate health page and missing-route recovery | Data Health redirects to the Evidence archive. System status has its own page. The 404 retains a Dashboard link. |
| 10. Chart and 3D loading | The Trading chart is lazy-loaded with a sized placeholder. Atlas keeps 3D behind an explicit action. Some emitted chunks still exceed the raw 250 kB budget. |
| 11. Unused CSS and legacy JS | Deferred the unopened Trading evidence panel. A comprehensive stylesheet and polyfill removal pass remains open. |
| 12. Trading layout shift and blocking | Both layout-shift measurements passed. Desktop performance and blocking passed. Mobile performance and blocking still missed their targets. |
| 13. Alerts landmark and Atlas heading order | The alert table has a distinct landmark name and Atlas market cards use the next heading level. |
| 14. Keyboard access | Tested the skip link, sequential focus on default route states and the focused Trading and Evidence interactions listed above. The report leaves exhaustive keyboard coverage for every alert form variant, drawing mode and real-provider sign-in open. |
| 15. Metadata and indexing | Added route-specific title, description and Open Graph fields, and kept private indexing off by default. Demo indexing is explicit at build time. |
| 16. Hosted security headers | The private gateway sets HSTS and preserves CSP. External reverse-proxy and certificate configuration still require an operator verification. |
| 17. Authorization and public API boundaries | Added private-host backend token checks, a web session gate and wrong-origin write protection. Read-only local market endpoints remain scoped to the four active markets. |
| 18. Privacy and retention at settings | Alerts explain delivery and opt-out. AI settings identify encrypted server-side SQLite storage and backup retention. No real notification was dispatched for this audit. |
| 19. Demo and production modes | Demo only reads an explicitly permitted snapshot and blocks writes. Local/private-host analysis refuses fixture-tagged inputs. No actual public deployment was made. |
| 20. Operational readiness | Status reports candle freshness, last statistics publication, archive coverage, AI test timestamp, alert configuration and the most recent recorded delivery. The recorder remains optional and was not started. Holdout binding review remains a separate release check. |

## Remaining release checks

The smoke tests cover the private redirect, headers, mutation boundary, OAuth start flow, and mocked signed provider responses. Complete a real Google sign-in, verify notification delivery with real clients, and validate the HTTPS reverse proxy before private deployment. A full screen-reader pass and all state-dependent keyboard paths remain open. The status page has no recorder heartbeat when the recorder is disabled or its health file is unconfigured.

The application reports absent data as unavailable. The replay figures apply to the active saved BTC/ETH scopes and their recorded assumptions. No new replay or training job was queued for the audit.

## Reproduction

Run the normal local server with the real evidence directory and the isolated stats publication. Set `IA_BROWSER_EXECUTABLE` to a local Chromium-family browser and run `node scripts/e2e/phase20-audit.mjs`. Run `node scripts/e2e/phase20-modes.mjs` separately to exercise the deployment modes. The Lighthouse measurements use the same local Trading page with reduced motion and the same local API.

See the [audit bundle](../artifacts/site-audit-2/audit-bundle.zip). It contains this report and screenshots, with no environment files, database exports, candle files or raw API responses.
