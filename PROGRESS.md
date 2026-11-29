# InsightAxis progress

Single place for phase status, deferred work with owners, the dependencies of the Phase 6 tools,
and what has already been verified (so passed suites are not run again without a reason).
Phase reports with details: `docs/phases/phase-N.md`.

**Standing rule (also in `.kiro/steering/testing.md`):** tests that passed are not run again unless a file they cover changed.
The ledger below says what passed, where, and which paths it covers.

## Release blockers

These must be done before the repository is ever made public or released. Nothing here is optional.

1. **Third-party template.** `docs/design/reference-template/` (the template's code, images and meshes) states no license.
   Before the repo is made public:
   - remove `docs/design/reference-template/` and any copied template assets from the whole git history (`git filter-repo`), not only from the latest commit;
   - replace them with original assets (the shipped UI keeps only what we wrote: CSS, the shader port, icon paths, the crystal geometry);
   - confirm in writing that we have rights to anything derived from the template that remains.
   Until then the repository stays private.
## Phases

| Phase | Scope | Status | Commits |
| --- | --- | --- | --- |
| 1 | Shell, streaming indicators, history API, browser-direct live feed | Done | 3257133, 8459f49, dd7c5ac, 0ff2079, c46dd02, 787fccd |
| 2 | Providers, DuckDB store, search, relay, reconnect/backfill, freshness | Done | fb2f0f9, 48edd9b, 17874a2, 02a3ea9 |
| 3 | 14 indicators, TA-Lib parity, drawing tools, KLineChart evaluation | Done | 0b1fbef, 7a9ae93; independent reference tests and ALMA fix 0fe4360 |
| 4 | Structure and pattern engines (swings, market structure, sweeps, zones, candles, chart patterns) | Done; report `docs/phases/phase-4.md` | see git log |
| 5 | Order-flow data (5a), Elliott Wave engine (5b) | Done; report `docs/phases/phase-5.md` | see git log |
| 6 | Analyst agent, tools, Settings > AI Models (BYOK) | Done; report `docs/phases/phase-6.md`. No real provider was called (no keys): presets are documentation-checked only | see git log |
| 7 | Verdict ledger, calibration, backtest, alerts | Done; report `docs/phases/phase-7.md`. Real push and Telegram delivery not verified (no push service reachable from headless Edge, no bot) | see git log |
| 8 | Performance, accessibility, hardening | Done; report `docs/phases/phase-8.md`, security model `docs/security.md` | see git log |
| 9 | Full verdict and replay evidence, AI limits and chat, chart tools, patterns, and large-history performance | 9.1, 9.4, 9.2, 9.5 and 9.3 delivered with the limits below. 9.6 reached the timing targets in the synthetic cloud benchmark. Report `docs/phases/phase-9.md` | see git log |
| 10 | Evidence and reliability | 10.1 format-2 import audited read-only: 10,991/11,052 receipts imported with source checksums verified; pre-holdout Parquet audit verified 8,815/8,815 imported partitions, and integrity-only holdout audit verified 2,176/2,176. The 61 missing metrics archives and candle defects remain disclosed. 10.2 registered. 10.3 A1 rerun completed once for each of the same 21 configurations; every result payload exactly matches the historical run. 10.4–10.6 tested in scope. All strategies Unvalidated; holdout sealed | A1 run `phase10-a1-rerun-2026-11-28`, see the Phase 10 commits |
| 11 | Shared evidence statistics, paper logging and app surfaces | 28 full-history Binance replay jobs and matched B0/B1 comparisons completed. The eight full-data captures met two seconds. Collection filters, tags, notes, export and live-off states implemented. No validated edge. | [Phase 11 full-history report](docs/phases/phase-11-full-history.md) |

## Phase 8 list (owner: Phase 8, set 2026-11-22)
| ID | Item | Acceptance |
| --- | --- | --- |
| P8-1 **Done: p95 24.1 ms, n=404** | Standalone latency run | Tick-to-pixel p95 measured with no other browser job running, n >= 300, on the Docker stack; the number and conditions are written in the ledger. The smoke check stays, but its result is not the latency record |
| P8-2 **Done** | Local access protection for the API | A local token (or equivalent) is required for state-changing and key-using routes (`/ai/*`, alerts, ledger writes) so another local process or page cannot use stored keys; documented and tested |
| P8-3 **Done** | Pattern-overlay mobile and touch check | Pattern layers, hit areas and the verdict card are checked on a touch viewport (real touch events in the browser suite); findings fixed or listed |

## Resume notes
Execution mode from 2026-11-22: continue through Phases 7 and 8 without stopping between phases. At each phase end: run only the suites whose paths changed
(ledger below), fix failures, commit, update this file. Stop only when blocked, a credential is missing, a decision is costly to reverse, or tests keep failing.

## Deferred from Phase 3: owner phase and acceptance

Each item has one owner phase. An item is `Verified` only when its acceptance column is met and the
tests are in the ledger below.

| ID | Item | Why it was deferred | Owner | Data it needs | Acceptance |
| --- | --- | --- | --- | --- | --- |
| D1 | Market structure (BOS / CHoCH) **Verified (Phase 4)** | Needs confirmed swings, which are the shared base of all structure engines | Phase 4 | OHLC only | Events carry bar, level and the swing they break; closed-bar only (no repaint); hand-computed fixtures |
| D2 | Liquidity sweeps (and equal highs/lows) **Verified (Phase 4)** | Needs the same swings | Phase 4 | OHLC only | Event on the sweeping bar's close; wick-beyond and close-back rules tested; no lookahead |
| D3 | Supply / demand zones **Verified (Phase 4)** | Needs swings, ATR displacement and structure breaks | Phase 4 | OHLC only | Zone, strength inputs and state (fresh, tested, mitigated) are deterministic and tested |
| D4 | Volume delta **Verified (Phase 5)** | Needs buy and sell volume per bar, which the history path does not carry | Phase 5 (5a) | Taker buy volume per bar. Binance klines have it; Bybit and Coinbase do not | Stored in DuckDB with the bar; live bars built from trade sides; venues without it return `unavailable`, never an estimate |
| D5 | CVD (cumulative volume delta) **Verified (Phase 5)** | Built on D4 | Phase 5 (5a) | Same as D4 | Resets at a stated anchor; equals the running sum of D4; tested against a hand-computed series |
| D6 | Order-book imbalance **Verified (Phase 5, Binance spot)** | Needs a depth stream; there is no history | Phase 5 (5a) | Live depth (Binance, Bybit browser-direct) | Live-only, labelled as accumulating from page load; no value when depth is not connected |

Reason for Phase 5 for D4 to D6: they are data-layer changes (schema, providers, worker assembler),
not chart-pattern logic, and Phase 4 stays OHLC-only so every engine is testable on fixtures.

## Phase 6 tool dependencies (hard gate)

The agent may only report numbers that come from a deterministic tool. These tools must not be
started until every row they depend on is `Verified` in this file.

| Tool | Depends on | Consequence if an input is missing |
| --- | --- | --- |
| `key_levels` | D3 supply/demand zones, D2 liquidity sweeps and equal highs/lows, Phase 4 swings. Optional evidence: D4 volume delta (zone strength), D6 order-book imbalance (live context) | Levels from D2 and D3 still returned. Evidence from D4 or D6 is listed under `unavailable` with the reason |
| `market_structure` | D1 BOS/CHoCH, D2 liquidity sweeps, Phase 4 swings. Confirmation: D4 volume delta and D5 CVD (flow versus structure) | Structure returned. Flow confirmation is listed under `unavailable` |

Rules for both tools:
- The output lists the engine ids and versions it used (`inputs`) and anything it could not use (`unavailable`).
- Every number the LLM may quote comes from these outputs; the validator rejects any other number.
- No tool estimates missing order-flow data. `unavailable` is a valid answer.
- Phase 6 starts only after D1 to D6 are `Verified`; the gate is checked here before the first tool is written.

## Verification ledger

Rule: a suite is run again only if a file under its paths changed after the commit in `Last verified`.
Check with `git diff --name-only <commit> -- <paths>`; empty output means the result still stands.
When a suite is run, update its row in the same commit.

| Suite | Command | Paths | Last verified | Result |
| --- | --- | --- | --- | --- |
| Indicators: unit, TA-Lib parity, independent reference, volume delta/CVD | `npm test -w @insightaxis/indicators` | `packages/indicators` | Phase 5 commit | 109 pass |
| Patterns: hand-built fixtures, mirror, no-lookahead properties, TA-Lib engulfing | `npm test -w @insightaxis/patterns` | `packages/patterns`, `packages/indicators/src` | Phase 9.3 commit | 67 pass |
| Elliott Wave engine: hand-worked rules, per-rule breaches, mirror, no-lookahead, unmodelled-structure hints | `npm test -w @insightaxis/ew-engine` | `packages/ew-engine`, `packages/indicators/src` | Phase 6 commit | 45 pass |
| Agent: packet, tools, validator, engine-only verdict, orchestrator with a mock model, alert evaluator, traceability | `npm test -w @insightaxis/agent` | `packages/agent`, `packages/ew-engine/src`, `packages/patterns/src`, `packages/indicators/src` | Phase 9.3 commit | 103 pass |
| API | `uv run --project apps/api pytest` | `apps/api` | Phase 9.2 commit | 354 pass, 5 skipped (network); AI tests use a mock provider only; 47 new limits, budgets, tasks, streaming and environment-import tests; `ruff check` and `ruff format --check` clean |
| Web unit | `npm test -w @insightaxis/web` | `apps/web/src`, `packages/indicators/src`, `packages/agent/src` | Phase 9.6 commit | 127 pass |
| Web typecheck after overview changes | `npm run typecheck -w @insightaxis/web` | `apps/web`, `packages` | Phase 9.6 commit | Pass |
| Web typecheck and lint | `npx tsc --noEmit`, `npx eslint` in `apps/web` (the build also type-checks) | `apps/web`, `packages` | Phase 9.2 commit | 0 errors, 0 problems; `next build` passes (inside the Docker build) |
| Browser smoke (Phases 1 and 2) | `node scripts/e2e/smoke.mjs` | `apps/web/src`, `apps/api/src` | Phase 9.2 commit, against Docker | 25/25 (a first run in 9.2 gave 24/25 on the live Coinbase relay check and passed on rerun) (earlier first runs sometimes missed the 100 ms tick-to-pixel bar when started right after other browser jobs; the standalone latency run below is the latency record) |
| Browser Phase 3 | `node scripts/e2e/phase3.mjs` | `apps/web/src` | Phase 9.2 commit, against Docker | 32/32 |
| Browser Phase 4 | `node scripts/e2e/phase4.mjs` | `apps/web/src`, `packages/patterns/src` | Phase 9.2 commit, against Docker | 14/14 |
| Browser Phase 5 | `node scripts/e2e/phase5.mjs` | `apps/web/src`, `apps/api/src`, `packages/ew-engine/src` | Phase 9.2 commit, against Docker | 21/21 (9.4 note: first run 20/21: the rule-row check expected 4 rows, the current BTC count is a developing A-B with 2 rules; the check now compares with the shown count's rule count) |
| Browser Phase 6 (mock OpenAI-compatible provider; no real provider) | `node scripts/e2e/phase6.mjs` | `apps/web/src`, `apps/api/src`, `packages/agent/src` | Phase 9.2 commit, against Docker | 54/54 (settings now list 16 presets) |
| Browser Phase 7 (ledger on real bars, backtest cross-check, alerts; mock model not needed) | `node scripts/e2e/phase7.mjs` | `apps/web/src`, `apps/api/src`, `packages/agent/src` | Phase 9.2 commit, against Docker | 40/40 (ran before two small accessibility edits to the new controls; 9.4 note: first run stopped: two "Timeframe" selects on Backtest after the replay panel; script fixed. Push delivery to a real browser not exercised: registration refused in headless Edge) |
| Docker images | `docker compose build`, then the browser suites | `Dockerfile*`, `docker-compose.yml`, `apps`, `packages` | Phase 9.2 commit (api and web rebuilt) | Stack up; all ten browser suites against the containers |
| Browser Phase 8 (access protection, axe-core on 14 page states, keyboard, touch, page performance) | `node scripts/e2e/phase8.mjs` | `apps/web/src`, `apps/api/src`, `docker-compose.yml` | Phase 9.2 commit, against Docker | 47/47 (first 9.2 run 45/47: axe label-content-name-mismatch on the new "Leave out" button; fixed) |
| Browser Phase 9.1 (full verdict, overlay toggles, position size, log/percent scale) | `node scripts/e2e/phase9-1.mjs` | `apps/web/src`, `packages/agent/src` | Phase 9.2 commit, against Docker | 31/31 (the six plan and position-size checks ran: a plan existed) |
| Browser Phase 9.4 (replay from Backtest, in/out of sample, insufficient data, costs, fingerprint, ledger curve and breakdown, verdict card replayed block) | `node scripts/e2e/phase9-4.mjs` | `apps/web/src`, `apps/api/src`, `packages/agent/src` | Phase 9.2 commit, against Docker | 35/35; 2,000 bars BTC/USDT 1h replayed in 39.7 s (19.1 ms per decision) |
| Browser Phase 9.2 (mock provider: limits, budgets, usage counted exactly, rate-limit skip, task chains, streaming chat, Stop, budget stop, key never in pages/logs, axe on new states) | `node scripts/e2e/phase9-2.mjs` | `apps/web/src`, `apps/api/src`, `packages/agent/src` | Phase 9.2 commit, against Docker | 40/40 (first run 38/40: two test-script issues; then one axe finding on the chat log, fixed) |
| Browser chat validation (mock SSE) | `IA_BROWSER_PATH=/usr/bin/chromium node scripts/e2e/chat-validation.mjs` | `apps/web/src/components/dashboard/AskPanel.tsx`, `scripts/e2e/chat-validation.mjs` | Chat validation follow-up commit, no-Docker dev stack | Pass: unchecked draft is visible, rejection replaces the draft with its reason, an accepted answer is kept, and rejected text is excluded from follow-up requests |
| Browser chart tools and pattern scores (synthetic candles and trades) | `IA_BROWSER_PATH=/usr/bin/chromium node scripts/e2e/chart-layouts.mjs` | `apps/web/src/components/dashboard/{BarReplay,ChartPanel,ChartWorkspace,Dashboard,PatternList}.tsx`, `apps/web/src/lib/{chart-engine,market}`, `apps/web/src/lib/dashboard-store.ts`, `apps/web/src/app/globals.css`, `packages/patterns/src`, `scripts/e2e/chart-layouts.mjs` | Phase 9.6 commit, no-Docker dev stack | Pass: layout, replay, comparison, volume profile, new patterns and descriptive scores |
| Offline AAPL 1D historical replay | Engine-only `replayDecisions` and API `resolve_decisions` / `summarize_run` | `packages/{agent,patterns,indicators,ew-engine}/src`, `apps/api/src/insightaxis_api/ledger` | Phase 9.3 commit | 506 candles and 387 decisions. In sample 34 resolved trades, mean −0.376R. Out of sample 12 resolved trades, insufficient data. Every chart-pattern group has n < 30. Source and details in the Phase 9 report |
| Standalone latency (tick-to-pixel, nothing else running) | `node scripts/e2e/latency.mjs` | `apps/web/src/lib/market`, `apps/web/src/lib/chart-engine` | Phase 9.1 commit, against Docker | p50 15.1 ms, p95 24.1 ms, n=404 (one run, one laptop) |
| Synthetic 100k-candle profile | `IA_BROWSER_PATH=/usr/bin/chromium node scripts/e2e/large-history.mjs` | `apps/web/src/lib/{chart-engine,market}`, `apps/web/src/components/dashboard/ChartPanel.tsx`, `scripts/e2e/large-history.mjs` | Phase 9.6 commit, no-Docker dev stack | Pan max 16.8 ms, zoom-out max 100.0 ms, tick-to-pixel p95 20.7 ms (n=160). Baseline zoom-out max 1,700 ms |
| Final clean-checkout build and startup | `npm ci`, `uv sync --locked --project apps/api`, `npm run build`, `npm start` | `apps`, `packages`, root lockfile and startup scripts | Phase 9.6 commit | Pass with market endpoints disabled for the web startup check |
| Focused final axe-core and Lighthouse | Chromium axe-core on the four-chart dashboard and Lighthouse 12.8.2 mobile on the default production dashboard | `apps/web/src`, `packages` | Phase 9.6 commit | axe-core 0 WCAG A/AA violations in the tested state. Lighthouse performance 85, accessibility 100, best practices 96, SEO 63. Market endpoints disabled |
| Dependency audit | `npm audit --omit=dev`, `pip-audit` | `package-lock.json`, `apps/api/uv.lock` | Phase 8 commit | no known vulnerabilities |
| Phase 10.1 archive import and audit (offline ZIP fixtures) | `uv run --python 3.12 --with duckdb --with numpy --with polars --with pytest --with TA-Lib python -m pytest scripts/evidence/test_backtest_protocol.py scripts/evidence/test_binance_import.py -q` | `scripts/evidence/{binance_import,audit_import,test_binance_import}.py` | `ffe0548` | Covered by the 31-test targeted run; sorted metrics timestamps preserve source-order reversals and correct duplicate/gap counts. Ruff passed. |
| Phase 10.1 full Windows archive coverage | Read-only receipt inventory and pre-holdout Parquet checksum audit; volume reconciliation skipped; separate timestamp-only holdout audit | [Import report](docs/phases/phase-10-data.md#full-window-windows-import) and [recovery report](docs/phases/phase-10-recovery.md#phase-10-a1-rerun) | Local recovery | 10,991/11,052 receipts imported with all imported source checksums verified. Pre-holdout: 8,815/8,815 Parquet verified; 61 missing, zero corrupt/unverified. Holdout integrity-only: 2,176/2,176 source checksums and Parquet verified, zero missing/corrupt/unverified. aggTrades volume reconciliation was not run. |
| Phase 10.2 DSR, CSCV and bootstrap | `uv run --locked --project apps/api python -m pytest -q scripts/evidence/test_metrics.py` | `scripts/evidence/{metrics,test_metrics}.py` and Wilson interval from `apps/api/src/insightaxis_api/ledger/stats.py` | Phase 10.3 results commit | 3 passed on the Phase 10.3 bootstrap changes. DSR compared with an independent high-precision computation and PBO with hand-ranked splits. |
| Phase 10.3 evidence simulation and runner | Targeted pytest on `test_backtest_protocol.py` and `test_binance_import.py`; Ruff and `git diff --check` | `scripts/evidence/{archive_inputs,binance_import,run_benchmarks,test_backtest_protocol,test_binance_import}.py` | `b8be05a` | 31 tests passed. Covered A1 budget rules, frozen fingerprint identity, exclusions, funding jitter, and unsorted metrics timestamps. |
| Phase 10.3 historical output review (pre-A1) | Compare recovered Windows artifacts with the frozen protocol, trial register, and tracked result table | `docs/{EVIDENCE-PROTOCOL.md,EVIDENCE-TRIALS.csv,phases/phase-10-results.md}` and original `data/evidence` outputs | Run reported at `0ef1337`; initial artifact recovery | Recomputed input SHA and 21/21 fingerprints matched. The initial comparison did not execute strategies; the later approved A1 rerun and numerical comparison are recorded in the A1 row below. |
| Phase 10.3 full Windows import preflight | Inspect the recovered snapshot and the full format-2 receipts; verify the missing-receipt regression | [Development report](docs/phases/phase-10-results.md#review-of-the-full-window-import) and [recovery report](docs/phases/phase-10-recovery.md) | Local recovery | Original snapshot omitted all 84 expected SPOT 1h receipts. The old preflight checked only present receipts; the fail-closed check detects omissions. The A1 rerun passed with only the four approved SPOT 1h partitions excluded. |
| Phase 10 A1 rerun and comparison | `run_benchmarks.py` on train/validation only, one serial engine calculation per symbol/timeframe; direct JSON comparison and N=42 DSR sensitivity | `docs/{EVIDENCE-ATTEMPTS.csv,EVIDENCE.md,phases/phase-10-recovery.md}` and local `<evidence-root>\\phase10-a1-rerun-2026-11-28\\` | `b8be05a`, strategy calculation sources match `0ef1337` | 21/21 rerun attempts, 21 unique fingerprints; all trial metrics, daily returns, purged returns and selection results exactly match the historical outputs. Input SHA matches. Third attempts rejected by the actual ledger. No holdout price access. |
| Phase 10 evidence recovery | Targeted tests, Ruff, read-only audit, source checksum/REST checks, and frozen metadata comparisons | `scripts/evidence/{archive_inputs,test_backtest_protocol,audit_import}.py`, [recovery report](docs/phases/phase-10-recovery.md) | Local recovery | Original artifacts and input snapshot recovered; 21 fingerprints verified. The initial recovery was artifact-only; its later A1 numerical rerun is recorded in the row above. |
| Repository cleanup | Locked npm and uv setup, workspace lint and typecheck, web unit suite, targeted evidence fixtures, Chromium and Compose smoke checks | Root manifests, `scripts/dev.mjs`, `scripts/evidence/{archive_inputs,run_benchmarks,test_backtest_protocol}.py`, Collection and AI settings | Repository cleanup commit | 129 web and 11 evidence tests passed. Both Docker images built with a temporary cloud CA mount. Native startup and shutdown, browser ledger refresh, Compose health and the web-to-API ledger request passed. [Review and remaining work](docs/repository-cleanup.md) |
| Phase 11.2 stats and replay | Targeted API contract, replay, feed and market routes, web replay and golden tests, agent tests | Evidence overview, bounded data gate and replay job | `e79b632` | 60 API checks accounted for after rerunning the corrected contract case, 8 web replay and golden tests, 103 agent tests. |
| Phase 11.3 paper clock | Targeted paper, stats, security and web scheduler tests | Paper watch, analysis and instrumentation | `6d4aac2` | 31 API and 20 web tests passed. |
| Phase 11.5 and 11.4 stats pages | Targeted replay, stats and enrichment tests plus web typecheck and lint | Shared app panels and descriptive stats | `71f2e1d`, `8602be5` | 18 API and 9 web integration tests passed, followed by 5 enrichment and contract checks. |
| Phase 11.6 acceptance | `node scripts/e2e/phase11.mjs` against a fresh seed API and production web build | Dashboard, Analyze, Collection, Backtest and AI Models | Acceptance commit | Five captures. Four evidence-ready page loads took 389–666 ms. Analyze action took 632 ms. Browser verified paper controls and a bounded fixture replay. One Docker rebuild and production Compose smoke passed. |
| Phase 10.4 paper risk | `uv run --locked --project apps/api pytest -q apps/api/tests/test_risk.py` | `ledger/risk.py`, `test_risk.py` | Phase 10.4 commit | 6 passed on seeded net-R resampling, the sizing cap, costs, loss limits, heat and correlation. |
| Phase 10.5 paper forward and trust gate | `uv run --locked --project apps/api pytest -q apps/api/tests/test_paper.py` | `ledger/{edge,paper,service,store}.py`, `test_paper.py` | Phase 10.5 commit | 11 passed on gate boundaries, 100 comparable outcomes, drift, and live ledger enrollment and resolution with synthetic candles. |
| Phase 10.6 affected API suites | `uv run --locked --project apps/api pytest -q` on `test_{ai,api,store_history,providers,buy_volume,security,backtest,replay,ledger,feed_integrity,paper,risk}.py` | Analysis inputs, history and provider responses, ledger, replay and backtest | Phase 10.6 commit | 241 passed. Follow-up checks for final trust identity, ledger compatibility and session handling passed (13 and 15 tests). |
| Phase 10.6 web and golden regression | `npm run test -w @insightaxis/web -- src/server/analysis.test.ts src/server/replay.test.ts src/server/engine-golden.test.ts` | Web analysis and replay routes, engine output on the frozen candle fixture | Phase 10.6 commit | 26 passed. Final focused rerun on changed analysis and golden tests had 19 passes. |
| Phase 10.6 browser fixture smoke | Production `npm run build` and standalone Chromium with synthetic API responses | Backtest risk and provenance, saved verdict status, paper drift and equity, position sizing, feed-gap feedback | Phase 10.6 commit | Build and browser interactions passed. Phase 9.1 live-browser script was adjusted for the new sizing contract and passed syntax checking. The live provider suite was not run. |
| Phase 10 audit fixes | `pytest -q` on `test_{backtest,replay,ledger,paper}.py`, Vitest on `src/server/replay.test.ts`, and `npm run build` | Backtest metrics and API, run provenance, paper resolution, web replay | Audit fixes commit | 89 API and 7 web tests passed. Production build and typecheck passed. New cases cover winning-only metrics, mandatory revision and paper gaps around the exit. |
| Phase 10 audit archives and packaging | Import checks on official pre-holdout archives, synthetic archive and evaluator fixtures, container image builds and isolated startup | `scripts/evidence/binance_import.py`, `apps/api/Dockerfile`, [audit report](docs/phases/phase-10-audit.md) | Phase 10 archive audit commit | 7 import and 8 evaluator fixture tests passed. API wheel and web images built and started. New archive checks found source integrity gaps. No strategy trial was run. |

| Phase 11 real data | Serial bounded production replay and restart reuse pass | [Phase 11 real-data report](docs/phases/phase-11.md) | `571d8a7` replay source | 28 completed, 28 reused, 247 resolved across scopes, 0 holdout reads. 52.117 s total and 589.08 MiB sampled peak process-tree RSS. |
| Phase 11 real-data acceptance | Named API and web tests, production browser captures | [Phase 11 verification](docs/phases/phase-11.md#verification) | `d243fe8` UI | 76 targeted API tests and 10 replay and scheduler tests. All eight surfaces showed evidence in 449–780 ms. One final Docker rebuild and isolated Compose smoke passed. Live provider performance is unmeasured. |
| Phase 11 full-window follow-up | 28 verified replays, matched benchmark study, restart reuse and eight real-data browser captures | [Full-history report](docs/phases/phase-11-full-history.md) | `ecf3eb3` engine job and `82f514b` study | 13,343 resolved trades. 21m 50s serial replay, 635 MiB sampled peak, 28 receipts reused. Typed and browser checks passed. No engine scope proved superiority to both B0 and B1. |

## Phase 10 status

- A [phase-by-phase implementation audit](docs/phases/phase-10-audit.md) records scope, defects fixed, current archive integrity and outstanding verification.
- 10.1 tools, fixture evidence and the full Windows import are in [the import report](docs/phases/phase-10-data.md). The 61 missing archives are ETHUSDT USD-M futures metrics. Aggregate-trade volume reconciliation was not run for this A1 audit.
- 10.2 [protocol](docs/EVIDENCE-PROTOCOL.md) and [21-configuration grid](docs/EVIDENCE-TRIALS.csv) registered in `489fcee`. The runner commit `c822a2d` added fingerprints and specified when sparse-sample intervals are undefined. The fingerprints were regenerated at `0ef1337` and preserved by the results commit.
- 10.3's historical outputs are labeled **run on invalid data, not evidence**. The approved A1 rerun reproduced all 21 train/validation payloads exactly, with no nominee and no metric differences. The [development report](docs/phases/phase-10-results.md) preserves the historical table; the [recovery report](docs/phases/phase-10-recovery.md#phase-10-a1-rerun) has the side-by-side rerun table, DSR sensitivity and PBO.
- The [evidence recovery report](docs/phases/phase-10-recovery.md) inventories the original artifacts, checks pre-holdout source archives and records the exact reproduction blockers. The extended auditor checks legacy receipts and can distinguish missing or corrupt local Parquet files.
- 10.4 adds cost-aware, volatility-targeted paper sizing and seeded drawdown and ruin estimates in replay and backtest statistics. The estimates use independent resampling of observed net outcomes.
- 10.5 shows edge status in the verdict, ledger and backtest views. Engine-only verdicts with actionable plans can enter a live paper portfolio. Comparable replay references predate the enrolled trades. The approval evidence is operator-supplied and currently absent.
- 10.6 persists replay and backtest provenance, checks stale and gapped inputs before issuing verdicts, and checks a frozen engine output in the web suite. [EVIDENCE.md](docs/EVIDENCE.md) contains all 21 outcomes, the gate result per strategy, and the modeling and coverage limits.
- The final holdout is sealed: it received integrity-only checks, with no strategy price, statistic or plot access. Strategy calculations match original commit `0ef1337`; rerun harness/protocol provenance and limitations are recorded in the recovery report. The agent, indicator, pattern and Elliott Wave package suites were not re-run, unchanged since `ca3ff8e`.

## Phase 9 status
- 9.1 done: six-level bias with the Strong gate, confidence 0-100 and top factors (relative weight, uncalibrated), per-timeframe table (1D/4H/1H/15m), primary and alternate scenarios, entry zone and TP1-TP3, browser-only position size, EW alternates, "what would change my mind", chart overlay with layer/group/item switches, log and percent scale. Phase 8 a11y fixes for the new controls.
- 9.4 done: setup, pattern and wave-type labels on verdicts and ledger rows; replay of the engine-only verdict (labelled "replayed", fixed engine fingerprint, newest 30% out of sample and reported apart, fees and slippage on both legs, one trade at a time, groups under 30 trades "insufficient data"); live ledger breakdowns and the calibration curve; replayed history on the verdict card. One real replay is in `docs/phases/phase-9.md`.
- 9.4b done (review of 9.4): replay fetches each higher timeframe's own history (fingerprint now names the source), three more replays reported in full (ETH 1h, BTC 4h, and a control), verdict-card warning "negative expectancy after costs in replay", rule that engine changes need a new fingerprint and fresh markets or periods. The other browser suites were rerun in 9.2.
- 9.2 done: per-provider RPM/RPD/token limits and global daily budgets enforced before any call, usage counted and shown, task models and chains, streaming chat grounded in a saved verdict, Test connection JSON and long-context checks, privacy note, Cerebras and Hugging Face presets (GitHub Models retired 2026-07-30, so not added), environment import. Automatic re-analysis does not exist, so there was nothing to disable. No real provider was called.
- 9.2 follow-up: streamed chat text is visibly unchecked until validated. Rejected text is replaced by the rejection reason and omitted from follow-up model context. Focused browser check, web unit, web typecheck and lint of the changed component passed. The full Phase 9.2 browser suite was left unrun.
- 9.5 layouts: 1/2/4 chart layouts persist the market and timeframe of each panel. The focused browser check synced crosshairs and zoom between charts at the same timeframe and restored a secondary chart at a different timeframe. Web typecheck and lint of the new layout, sync and client code passed.
- 9.5 bar replay: move forward, back or to a selected position among up to 2,000 closed candles in an isolated chart with the selected indicators. The chart stays on the captured history while replay is active. The focused browser check, web unit, web typecheck and lint of the replay and layout components passed.
- 9.5 symbol comparison: overlay one watchlist symbol on the primary chart, rebased to the primary close at the first matching candle. The overlay takes only matching timestamps. Focused Chromium with synthetic candles, web unit and web typecheck passed.
- 9.5 volume profile: visible-range and UTC-session histograms sum quantities of actual observed trades from direct feeds. The worker retains up to about 20,000 observations while the feature is on. Historical volume by price, missing feed intervals and feeds providing only candles are unavailable. Both modes and the aggregation passed with synthetic trades. Phase 9.5 complete within these coverage limits.
- 9.3 done: new closed-bar chart and candlestick patterns and descriptive scores. Pattern ruleset 2.0.0 enters the engine fingerprint. A fresh historical AAPL 1D replay yielded insufficient data for every per-pattern hit rate. The Phase 9 report records the split and all outcome counts.
- 9.6 done for the synthetic cloud benchmark: wide views render grouped candles, summed volume and sampled indicators while retaining the full history. The longest measured zoom frame fell from 1,700 ms to 100.0 ms. Tick-to-pixel p95 with 100k loaded was 20.7 ms at the live edge. The run reached the zoom frame limit with no measured margin, and live exchange timing remains unverified on this renderer.
- One final Docker web rebuild stopped at `npm ci` with `SELF_SIGNED_CERT_IN_CHAIN` for the npm registry. The clean-checkout host build and production web startup passed. Lighthouse's best practices finding was a browser console error in the offline audit environment.
- All suites were rerun in 9.4 (API, web and agent paths changed). The standalone latency run was not (its paths did not change).
- Smoke and Phase 3 to 8 were rerun in 9.1 because the chart price series, toolbar and verdict card changed. The API suite was not rerun (no API change).

## Closing checks (2026-11-22)
- Lighthouse on the dashboard, Motion off: desktop 99 / 100 / 100 / SEO 63; mobile performance 65 to 78 (six runs), accessibility 100, best practices 100, SEO 63 (deliberate noindex). Details and limits: `docs/acceptance.md`.
- Clean-clone check: no-Docker path works after fixes and `npm test` passes in the clone; the Docker path from a clean clone did not finish (network too slow, 5 KB/s to PyPI). Found and fixed: token not found without Docker, dev and start listened on all interfaces, `npm start` needs the API started separately, stray `zones.ts`, stale README status, uv download timeout.
- Browser suites rerun after the UI changes: smoke 25/25 (one run missed the 100 ms bar right after a cold start), Phase 8 47/47. Phases 3 to 7 were not rerun: the closing changes touched the layout shell, emblem image, ambient effects and token lookup, not the chart, pattern, Elliott Wave, AI, ledger, backtest or alert code they cover.
- Standalone latency repeated after the changes: p50 14.4 ms, p95 22.1 ms, n=475.
- A `docker compose down -v` run in the clean clone also removed this machine's `insightaxis` volumes (same fixed project name); only test data and the candle cache were lost, and the README now warns about it.
- Push policy from now on: push only when asked. Local commits since `a40dc5e` are not pushed.

## Phase 8 status
Delivered the access token, request body limit, container hardening, accessibility fixes (axe-core clean on 14 page states), touch behaviour checked with real touch events, and the standalone latency run.
All three Phase 8 list items are done. Open, not blocking: real Web Push and Telegram delivery (Phase 7), screen-reader testing, smooth 100k-bar histories (zoom-out 38 fps), and the release blocker above (template assets in git history) before the repo goes public.

## Phase 7 status
Delivered the ledger with auto-resolution, calibration with the "insufficient data" rule, the locked Strong tier, the provider comparison, the backtest engine with walk-forward, and alerts (in-app, Web Push, optional Telegram).
Not verified: Web Push delivery to a real browser, Telegram against a real bot, Supertrend and Donchian values against an external reference.
Phase 8 list above is unchanged and still open: P8-1 latency run, P8-2 local access protection, P8-3 touch check of pattern overlays.

## Phase 6 status
Delivered the agent, Settings > AI Models, the verdict card and saved analyses. Not verified, because no keys exist: any real provider call, Test connection
against a real provider, model-driven tool calling on a real model. Presets DeepSeek (model list), xAI (model list, chat path), Fireworks (model list) and
Azure OpenAI (model list) are marked unverified in the UI. Open for later phases: local access token for the API (Phase 8), plan overlay on the chart,
verdict outcomes (Phase 7).

## Phase 5 status

D4 to D6 are verified, so the Phase 6 gate is open for `key_levels` and `market_structure` with these exceptions the tools must report as
`unavailable`: buy/sell split on every venue except Binance spot (history also Binance perpetuals); order-book imbalance except Binance spot.
Elliott Wave candidates are tool outputs too (`ew-engine`, version `EW_VERSION`).

## Phase 4 status

Delivered D1, D2, D3. The Phase 6 gate for `key_levels` and `market_structure` still needs D4 to D6 (Phase 5a) for their
order-flow evidence; the tools can return D1 to D3 results with the order-flow inputs listed as `unavailable` until then.
Details: `docs/phases/phase-4.md`.
