# InsightAxis site audit

**Scope:** read-only review of the production build served locally with synthetic market fixtures. No application code, data, or configuration was changed. Fourteen implemented UI routes plus a deliberate missing-route check were visited at 1440, 768, and 390 CSS pixels. Evidence includes 45 responsive screenshots, 15 first-main-control keyboard-focus screenshots, 28 route-level delayed/failed-API captures, and three forced Trading chart states. Relative evidence paths below are from this document.

**Severity:** P0 = broken; P1 = confusing or unprofessional; P2 = polish; P3 = nice-to-have. No P0 defect was found on an implemented route.

## Route inventory and navigation

**UI routes:** `/` (Dashboard), `/trading`, `/atlas`, `/atlas/btc`, `/atlas/eth`, `/atlas/gold`, `/atlas/silver`, `/collection`, `/backtest`, `/evidence`, `/data-health`, `/planner`, `/settings/ai`, and `/alerts`. A deliberate unknown path returned the expected 404. No `/privacy`, `/terms`, `/risk-disclaimer`, or `/about` page is implemented.

**Global navigation:** Dashboard `/`; Trading `/trading`; Atlas `/atlas`; Collection `/collection`; Backtest `/backtest`; Evidence `/evidence`; Planner `/planner`; AI models `/settings/ai`; Alerts `/alerts`; Search opens the command palette. Atlas links to the four asset detail routes. The home page links to Trading, Evidence, Collection, and the four market cards; asset pages link back to Atlas. The footer links externally to TradingView. The internal href inventory contained no broken links. `/data-health` is not linked in navigation and renders the same Evidence page/title as `/evidence`.

**API route handlers:** `/api/ai/[...path]` (GET/POST/PUT/PATCH/DELETE; allowlisted AI proxy); `/api/analyze` (POST); `/api/chat` (POST); `/api/evidence/replay` (GET/POST); `/api/phase12` (GET/POST); `/api/replay` (POST); `/api/v1/[...path]` (GET/POST/PUT/PATCH/DELETE; allowlisted backend proxy). Safe GET checks only; mutation-capable POST/PUT/PATCH/DELETE operations were not invoked. Health, candles, and symbol-search data were reachable without a user login. Ledger and AI-provider requests returned 401 without backend authorization.

## Shared technical results

- All implemented pages returned 200 at all three widths. The intentional unknown route returned 404 and one expected browser console error at each width. Other pages had zero console errors, warnings, page errors, failed requests, or HTTP errors. Slowest observed page resource response was 101 ms.
- `axe-core` found two moderate violations: duplicate landmark on `/alerts` (`landmark-unique`) and a skipped heading level on `/atlas` (`heading-order`). No other audited route had axe violations.
- First keyboard focus was made visible on each route's first main control; screenshots are `*-1440-focus.png`. This is not a full control-by-control keyboard-order certification. The shared skip link is present.
- Lighthouse on `/trading`: **desktop** Performance 87, Accessibility 98, Best Practices 96, SEO 60; **mobile** 96, 98, 96, 60. Desktop FCP/LCP 0.9 s, TBT 240 ms, CLS 0.057; mobile FCP/LCP 0.9 s, TBT 240 ms, CLS 0. The main scored opportunity was unused CSS (~150 ms estimated savings). Homepage Lighthouse estimated ~129 KiB unused JS, ~12 KiB unused CSS, and ~14 KiB legacy JS. The build contained ~2.2 MiB of JS chunks, with largest chunks ~661, ~310, and ~223 KiB; largest installed dependencies by disk size were Next.js (~213.9 MB), Three.js (~23.9 MB), and lightweight-charts (~3.1 MB).
- Security response headers observed: CSP (`frame-ancestors 'none'`), X-Content-Type-Options, Referrer-Policy, and Permissions-Policy. HSTS and X-Frame-Options were absent; CSP already blocks framing, but production HTTPS should emit HSTS. A client-bundle scan found no secret-like values. No environment-file contents or credential values were inspected or included.
- UI titles are route-specific for most pages; `/planner` falls back to `InsightAxis`. Open Graph metadata is generic and robots are explicitly `noindex, nofollow` (Lighthouse SEO 60). The favicon is present. The site is dark-only; no in-product theme or motion toggle was found. System reduced-motion preferences are respected. No cookie/privacy wording or consent UI was found.
- Screenshot inventory: `../artifacts/site-audit/screenshots/{route}-{1440,768,390}.png`, `*-1440-focus.png`, `*-{loading,error}-1440.png`, `trading-api-{loading,error}-1440.png`, and `trading-{loading,error,empty}-1440.png` (91 PNGs total). Path-like text and credential-variable text were masked in screenshots; the AI environment-key section was also masked. The route-level loading/error captures interrupt API requests across all 14 implemented routes; this does not guarantee a distinct state for every static/nested panel. The dedicated chart captures isolate Trading's loading/error/empty states; other empty states are visible in normal route screenshots.

## Route-by-route findings

### `/` — Dashboard

- **P2** — [Evidence](../artifacts/site-audit/screenshots/home-1440.png): the homepage shows market cards and an “Unvalidated” paper-only notice, but its document title and H1 are only “InsightAxis.” **Fix:** use a descriptive dashboard title/heading while retaining the brand.
- **P1** — Market-card figures in this run came from synthetic fixtures, while the UI does not identify the feed as demo data. **Fix:** label fixture/demo data in the UI and never present it as a live exchange quote.

### `/trading` — Trading

- **P1** — [Evidence](../artifacts/site-audit/screenshots/trading-1440.png): the synthetic chart displays exchange-branded market context and prices without a demo/seed label; the status says “Awaiting exchange update” while seeded bars render. **Fix:** disclose fixture provenance and distinguish it from live exchange data.
- **P1** — [Evidence](../artifacts/site-audit/screenshots/trading-1440.png): the page says “No verdict yet” but does not show the shared explicit “Unvalidated: paper trading only” status near the primary analysis controls. **Fix:** show the status consistently before analysis and beside any generated verdict.
- **P1** — [Evidence](../artifacts/site-audit/screenshots/trading-empty-1440.png): an empty candle response leaves chart panels blank without explaining that history is empty or giving a next step. **Fix:** show a clear empty-state message and retry/market-selection action.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/trading-1440.png): a small cube glyph remains before the venue breadcrumb. It is not the former mountain/search mark, but may read as another brand mark. **Fix:** remove it if the intended UI is symbol-free, or keep it only with a clear semantic purpose.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/trading-loading-1440.png), [error](../artifacts/site-audit/screenshots/trading-error-1440.png): loading and fetch-error states are distinguishable; retry is automatic, but no manual retry action is shown. **Fix:** add a retry control and state the retry interval.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/trading-390.png): mobile chart controls and panels fit, but the quote/indicator units and timezone for the cached timestamp are not consistently explicit. **Fix:** label quote currency, indicator units, and timestamp timezone.

### `/atlas` — Market atlas

- **P1** — [Evidence](../artifacts/site-audit/screenshots/atlas-390.png): the mobile heatmap has two populated quotes and reports Gold/Silver as awaiting quotes; the trailing message is clipped at the right edge. **Fix:** wrap the status text and provide a per-market retry or source-status action.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-1440.png): the heatmap shows percentage and price-like numbers without explicit labels/quote units; “refreshed” time has no timezone. **Fix:** label price/change fields and render a timezone.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-1440-focus.png): axe reports `heading-order` on the market cards. **Fix:** use a heading level that follows the page H1 hierarchy.

### `/atlas/btc` — Bitcoin

- **P1** — [Evidence](../artifacts/site-audit/screenshots/atlas-btc-1440.png): the market quote uses synthetic fixture data while identifying the exchange provider, without a demo-data label. **Fix:** display fixture provenance or use verified live data.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-btc-1440.png): quote card values have no field labels or quote-currency unit, and refresh time has no timezone. **Fix:** label last price/change and show UTC or the user's timezone.

### `/atlas/eth` — Ethereum

- **P1** — [Evidence](../artifacts/site-audit/screenshots/atlas-eth-1440.png): the fixture quote is presented in exchange context without an explicit synthetic/demo label. **Fix:** disclose the source and mode.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-eth-1440.png): the quote card omits explicit labels/units for its figures and timezone for refresh time. **Fix:** show field labels, quote currency, and timezone.

### `/atlas/gold` — Gold

- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-gold-1440.png): the quote is unavailable and the message provides no retry or next step. **Fix:** expose retry/status and identify when quotes are expected.

### `/atlas/silver` — Silver

- **P2** — [Evidence](../artifacts/site-audit/screenshots/atlas-silver-1440.png): the quote is unavailable and the message provides no retry or next step. **Fix:** expose retry/status and identify when quotes are expected.

### `/collection` — Collection

- **P1** — [Evidence](../artifacts/site-audit/screenshots/collection-1440.png): Live paper, Replayed, and Backtest all remain “Awaiting statistics” with “Last updated Unrecorded”; the local statistics worker has not published the collection. **Fix:** show worker health, last successful refresh, and a user-actionable setup/retry path.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/collection-error-1440.png): on API failure, “Failed to fetch” appears alongside “Loading precomputed collection statistics…”, so the panel appears both failed and still loading. **Fix:** make error/loading states mutually exclusive and provide retry.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/collection-390.png): the card layout stacks cleanly on mobile and the page-level paper-only disclosure is clear; no collection-specific statistic can be verified because the panel is empty. **Fix:** preserve the disclosure on populated saved/ledger rows.

### `/backtest` — Strategy backtesting

- **P1** — [Evidence](../artifacts/site-audit/screenshots/backtest-1440.png): no cached closes or replay sample is available, so the primary backtest form cannot produce representative results from the current fixture set. **Fix:** clearly identify the required archive/data source and distinguish unavailable data from a completed zero-result test.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/backtest-390.png): the selected “EMA cross · Unvalidated” option is clipped in its mobile control. **Fix:** shorten the option label or widen/allow wrapping without hiding status.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/backtest-390.png): the strategy selector communicates “Unvalidated”; keep that label attached to any result and do not describe exploratory optimization as a validated edge. **Fix:** persist the status in the results/export labels.

### `/evidence` — Trading evidence

- **P1** — [Evidence](../artifacts/site-audit/screenshots/evidence-390.png): benchmark columns collapse into narrow vertical fragments on a 390px viewport, making names, counts, and metrics unreadable. **Fix:** switch to responsive metric cards or a deliberately horizontally scrollable table with a visible affordance.
- **P1** — [Evidence](../artifacts/site-audit/screenshots/evidence-1440.png): the plot is captioned “Mean net R · 95% intervals” but has no numeric x-axis ticks/scale. The page clearly says no configuration shows a validated edge and marks the ranking exploratory, but “highest validation return” can still be mistaken for an approved edge. **Fix:** add a labeled numeric axis and qualify ranking labels as exploratory/unvalidated.
- **P2** — The benchmark provides a Phase 10 A1 source, UTC period (2024-05-17 to 2025-03-10, end-exclusive), 297 daily observations, per-row trade counts, and fingerprints. However, Sharpe confidence intervals are “Unrecorded,” B0 has no per-trade interval, and cost assumptions for “net return” are not shown in the visible table. **Fix:** publish the missing uncertainty/cost provenance or mark the affected metrics unavailable.
- **P2** — The page explicitly says “No configuration shows a validated edge” and “Holdout sealed,” a strong honesty control. Archive coverage still says zero verified series and no configured store. **Fix:** retain the warning and link the empty state to a concrete archive setup/status explanation.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/evidence-error-1440.png): the forced API failure is rendered as a generic “Failed to fetch” status without a retry action in the market-evidence block. **Fix:** use a plain-language message and expose retry where the request can safely be repeated.

### `/data-health` — Evidence alias

- **P2** — [Evidence](../artifacts/site-audit/screenshots/data-health-1440.png): this route renders the same Evidence page and title as `/evidence`, is absent from navigation, and creates a duplicate/orphan entry point. **Fix:** redirect to `/evidence` or give it distinct health content and navigation.

### `/planner` — Trade planner

- **P2** — [Evidence](../artifacts/site-audit/screenshots/planner-1440.png): the page correctly says decision support is unvalidated and plans are simulated/not orders, but its title falls back to “InsightAxis.” The rest of the screen is mostly empty after the short form. **Fix:** add a descriptive title and a useful empty-state/example plan without implying execution.

### `/settings/ai` — AI models

- **P2** — [Evidence](../artifacts/site-audit/screenshots/settings-ai-1440.png): zero providers, keys, requests, and tokens are clearly shown, but “Encrypted locally” may be read as browser-local storage while the setup copy describes API-side handling. **Fix:** say precisely where credentials are encrypted and stored. Sensitive setup text was masked in this screenshot.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/settings-ai-error-1440.png): provider/evidence API failure is displayed as the generic “Failed to fetch.” **Fix:** name the failed service/action in user-facing terms and offer a retry.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/settings-ai-390.png): the mobile layout is readable, but the large vertical separation between budget controls and engine evidence makes the page feel disconnected. **Fix:** tighten section spacing or add a persistent section navigation.

### `/alerts` — Market alerts

- **P2** — [Evidence](../artifacts/site-audit/screenshots/alerts-1440.png): axe reports one moderate `landmark-unique` violation on the rules section. **Fix:** give the section a unique landmark label or use a non-landmark container.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/alerts-error-1440.png): a forced status-request failure is shown as “Failed to fetch” with no retry affordance, although alert creation remains available. **Fix:** add a retry/status action and clarify which notification channels are affected.
- **P2** — [Evidence](../artifacts/site-audit/screenshots/alerts-390.png): alert creation is available and empty alert/fired-alert states are explicit. The test-alert action and push setup have no adjacent explanation of what is sent or how to revoke it. **Fix:** add concise delivery/privacy guidance and a notification-management link.

## Cross-route metadata

- **P2** — [Evidence](../artifacts/site-audit/screenshots/home-1440.png): Open Graph title/site name are generic and all pages are noindex. If the application is intended to be public/discoverable, this suppresses search indexing; if private/internal, the setting is appropriate but should be documented. **Fix:** decide and configure an explicit public/private indexing policy with route-appropriate OG descriptions.

### 404 / not-found

- **P2** — [Evidence](../artifacts/site-audit/screenshots/site-audit-missing-1440.png): the unknown route returns a clear “Page not found” and the expected 404; no recovery links beyond shared navigation are present. **Fix:** add a direct home/Trading recovery action.

## API route findings

### `/api/ai/[...path]`

- **P2** — [Evidence: safe unauthenticated GET probe returned 401 for protected AI-provider data.] The route is allowlisted and supports multiple mutation verbs; browser pages themselves are public. **Fix:** keep the allowlist narrow, ensure each write remains same-origin/authorized, and add authenticated API contract tests. No write operation was called.

### `/api/analyze`

- **P2** — [Evidence: route definition; POST-only.] Same-origin, JSON, schema, concurrency, and cost controls are present. **Fix:** add a non-mutating readiness/status affordance for users before analysis; POST was not called under the read-only scope.

### `/api/chat`

- **P2** — [Evidence: route definition; POST-only.] Same-origin and input checks plus a concurrency limit are present. **Fix:** expose clear user-facing provider/quota errors; POST was not called.

### `/api/evidence/replay`

- **P2** — [Evidence: route definition; safe GET status path only.] POST starts replay work and may use a worker; no mutation was requested. **Fix:** keep worker status/readiness visible and test status transitions in a separate non-read-only test.

### `/api/phase12`

- **P2** — [Evidence: route definition; GET is read-only, POST starts/pauses paper watches.] Current UI reports the statistics worker has not published data. **Fix:** add worker freshness/health and explain missing data; POST was not called.

### `/api/replay`

- **P2** — [Evidence: route definition; POST-only.] A replay can consume CPU and start work, so it was not invoked. **Fix:** retain concurrency limits and communicate estimated workload before starting.

### `/api/v1/[...path]`

- **P2** — [Evidence: safe GET probes; public health/candles/symbol search returned data, protected ledger paths returned 401.] The catch-all proxy is allowlisted and responds without a user login for public data. **Fix:** document which resources are intentionally public and monitor unauthenticated access; no write operations were called.

## Engine and data honesty

- **Market quotes/charts:** In this run the UI showed BTC/ETH fixture-derived price/change values and technical series (OHLC, HMA, volume, RSI, MACD), plus exchange labels and refresh/cached timestamps. The feed was seeded/synthetic but the UI did not say so; exchange/provider attribution alone is insufficient provenance. No public sample count or complete observation period was displayed beside the chart. The top-level “Awaiting exchange update” status conflicts with rendered fixture candles.
- **Atlas:** BTC/ETH quote cards and heatmap figures had provider and refresh time, but no explicit demo provenance, field labels for every number, or timezone. Gold/Silver were explicitly unavailable/awaiting quotes.
- **Published benchmarks:** The Evidence page supplies source/benchmark name, UTC observation period, 297 daily observations, trade counts, fingerprints, and a “no validated edge/holdout sealed” warning. B0 is a 14-market portfolio without a per-trade interval. Sharpe 95% CIs and cost assumptions for the visible net-return figures are unrecorded/not shown. The “highest validation return” phrasing should remain explicitly exploratory.
- **Replay/paper/backtest and collection:** Current views report zero cached closes/replays, 0 of 30 collected trades, 0 of 100 resolved live trades, and “Awaiting statistics”/“Unrecorded.” They do not claim a positive edge, but the empty stats-worker state lacks a clear remediation path.
- **AI settings and alerts:** Usage figures are local/server counters with a UTC day label on the settings page; no provider is configured in this run. Alert and push counts are zero and are presented as empty states.
- **Unvalidated status consistency:** Explicit wording appears on Dashboard, Collection, Backtest selection, and Planner; Evidence says no configuration shows a validated edge. Trading's main heading/verdict area says “No verdict yet” but lacks the explicit paper-only status. Atlas quote-only pages make no edge claim. Current Collection has no populated rows to verify per-row tags; saved/ledger surfaces should preserve an explicit Unvalidated state rather than make it indistinguishable from missing data.
- **Profit/return wording:** “Profit factor” appears as a backtest metric/selection, not as a claimed realized profit in the sampled empty state. “Net return” is used for published benchmark metrics; period/sample provenance is present, but cost provenance is not visible. “Validation return” is accompanied by an exploratory/not-tested qualifier and the site-level no-validated-edge banner; keep those qualifiers adjacent on mobile as well.

## Prioritized backlog — top 20

### First impression and design polish

1. **P1** Label all synthetic/demo market data and reconcile fixture bars with the “Awaiting exchange update” status.
2. **P1** Replace the compressed mobile Evidence table with responsive cards or an explicit horizontal-scroll table.
3. **P1** Add clear chart empty-state messaging and a manual retry action for failed candle loads.

### Content and wording

4. **P1** Show “Unvalidated: paper trading only” consistently on Trading and any generated verdict.
5. **P1** Clarify net-return cost assumptions, missing confidence intervals, and exploratory “validation return” wording.
6. **P2** Add labels, units, and timezone to quote values, indicator series, and refresh/cached timestamps.

### Missing pages and features

7. **P1** Add Privacy, Terms, and risk-disclaimer content; add About if the product is public-facing.
8. **P1** Give Collection/Evidence missing-statistics states a worker-health explanation and actionable setup/retry.
9. **P2** Redirect `/data-health` to `/evidence` or make it distinct and navigable; add a 404 recovery action.

### Performance

10. **P1** Split chart/3D code and defer non-visible features to reduce the largest JS chunks.
11. **P2** Remove unused CSS and audit the ~129 KiB unused JS / ~14 KiB legacy JS Lighthouse estimates.
12. **P2** Reduce desktop layout shift (CLS 0.057) and blocking work (TBT 240 ms) on Trading.

### Accessibility

13. **P2** Fix the duplicate Alerts landmark and Atlas heading-level violation reported by axe.
14. **P2** Run a complete keyboard-order audit across all form fields, chart controls, dialogs, and responsive navigation.
15. **P3** Keep reduced-motion support and consider a visible motion preference control for the animated backdrop.

### Security

16. **P1** Enable HSTS on the HTTPS production host; retain CSP `frame-ancestors 'none'`.
17. **P2** Document which API resources are intentionally public and add authorization regression tests for protected proxy paths.
18. **P2** Add privacy/retention details beside browser push, alert delivery, and AI credential configuration.

### Deployment readiness

19. **P1** Define a production data-source mode that cannot silently present seeded fixtures as exchange data.
20. **P2** Add deployment checks for statistics-worker health, quote freshness, API readiness, and expected cache/holdout provenance before enabling public use.
