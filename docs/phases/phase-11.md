# Phase 11 evidence surfaces

The pre-existing app had separate ledger and replay summaries. A fresh instance had no local replays or resolved paper positions. The Phase 10 Windows archives and trial results are separate from the application ledger. Phase 11 uses application replay and distinct prospective paper records. Phase 10's variant registry, holdout boundary and trust gate remain in effect.

## 11.2 Shared statistics and replay jobs

The typed `GET /api/v1/evidence/stats` response selects a market and keeps the latest bounded replay's out-of-sample trades separate from paper positions. Outcomes include net R, maximum cumulative drawdown in R, sample volatility in R, non-annualized trade Sharpe and a deterministic circular five-trade block-bootstrap 95% interval, time exposure based on the union of active trade intervals, and regime counts. Sharpe needs at least 30 outcomes and nonzero dispersion. Empty and unknown results remain explicit.

The application background replay accepts one market at a time in a process. The job uses the unchanged decisions and fee model of the existing application replay, with up to 400 bars per timeframe. Fetch and resolution requests share the server-enforced cutoff before 2025-03-10 UTC. Historical bars must be closed, aligned, finite, continuous and reach the last eligible bucket. Gaps, unsupported market sessions and insufficient history block the job. Jobs are process-local, while completed runs persist in the ledger. No registered Phase 10 variant was evaluated.

Verification includes the typed response contract, a fixture proving provider calls stop before the holdout boundary and boundary decisions are refused, and the existing web replay, engine golden and agent suites.

## 11.3 Prospective logging

Paper tracking is opt-in for each continuously traded market and timeframe. The web process claims at most one due observation per 15-second cycle. SQLite persists tracking, expiring leases, the forward clock, completed observation cursor and catch-up counts. The existing engine-only analysis, paper risk enrollment and resolver handle each fresh verdict. The existing trust gate remains unchanged.

A catch-up label counts missed intervals when a current observation succeeds after a gap. The scheduler does not backdate verdicts or paper entries. Failed data-quality checks remain visible and leave the observation eligible to retry. A stable verdict ID lets a worker resume after a saved observation. For the automatic logging path, the live candle lookback must fit after the sealed Phase 10 interval; the worker rejects a market when its full warmup would cross it. The elapsed clock measures wall time since first enabling this market, and is hidden while paused.

Verification: 31 affected API tests and 20 affected web tests passed, including claim deduplication, catch-up counts, holdout warmup rejection, persisted clock and retry-safe receipt IDs. Web typecheck and Ruff passed.

## 11.5 Page integration

Dashboard, the Analyze result, Collection, Backtest and AI Models use the same market-scoped evidence panel. It presents replay and live paper separately, shows resolved and open counts, explains missing samples and offers one-click replay, paper tracking, and retry. Collection's existing paper, calibration, comparison and breakdown views and Analyze's replay breakdown read under the evidence stats API. Manual Backtest and Replay tools retain their explicit run controls and result views.

Verification: 18 replay and stats API tests and 9 affected web tests passed. Web lint and typecheck passed. Seeded browser checks follow enrichment.

## 11.4 Descriptive enrichment

Regime coverage labels a trade by BTC's trailing 60-day return at the time of the trade, using continuous, closed Binance daily candles already in the application cache. Above +15% is bull, below −15% is bear, and the middle is sideways. Missing or noncontinuous history gives unknown. Historical and live cache reads are bounded on opposite sides of the sealed interval.

The market-state snapshot shows the cached close, its timestamp, the adjacent-bar move when present and the BTC regime. Key-level base rates count recorded target-1 and stop outcomes among resolved positions that had those levels. These are descriptive observed frequencies with denominators and optional Wilson intervals. Enrichment attaches only to the stats response and changes no engine input, plan, sizing or edge status.

Verification: five enrichment and shared-contract tests, web typecheck, lint and Ruff passed.

## 11.6 Acceptance

The acceptance API uses a new temporary store and a deterministic synthetic provider. Fixture runs and paper outcomes are for UI verification only. No live market result, Phase 10 strategy attempt, or holdout read was performed. The fixture refuses to serve timestamps in the sealed window. The production Next build ran against this API with Chromium headless.

| Surface | Evidence-ready time | Capture |
| --- | ---: | --- |
| Dashboard | 666 ms | `dashboard.png` |
| Analyze result | 632 ms from clicking Analyze | `analyze.png` |
| Collection | 411 ms | `collection.png` |
| Backtest | 414 ms | `backtest.png` |
| AI Models | 389 ms | `ai-models.png` |

The page timings measure navigation to visible replay and paper counts in one local browser context. These measurements cover the fixture and machine used for the test. They do not characterize production network latency. The browser also verified start/pause of paper tracking and completion of a bounded ETH fixture replay, with the stored result strictly before the cutoff. Existing paper trust-gate tests passed unchanged. Live exchange uptime and future paper collection depend on the deployment and its data providers.

To repeat locally, build Next with `NEXT_PUBLIC_API_URL=http://127.0.0.1:18131` and `NEXT_PUBLIC_BINANCE_WS_URL=ws://127.0.0.1:1`. From the root, start the fixture in a disposable directory with `PYTHONPATH=. uv run --project apps/api python scripts/e2e/phase11_seed.py --data-dir <empty-directory>`. Start the bundled web server on port 18130 with `IA_INTERNAL_API_URL=http://127.0.0.1:18131`, `IA_API_TOKEN=phase11-synthetic-fixture-api-token`, and `IA_BINANCE_DEPTH_WS_URL=ws://127.0.0.1:1`. Run `node scripts/e2e/phase11.mjs` with Chromium installed. The captures and timing JSON default to `artifacts/phase-11`.

One Docker Compose rebuild produced both images with TLS verification enabled and a temporary cloud CA secret for dependency downloads. A separate Compose smoke verified API health, the production Collection page and the token-protected stats proxy on a fresh empty ledger.

The existing Phase 10 data foundation remains separate. No Windows data store was copied into this environment. A live installation starts with its own counts, and the evidence panel points users to the relevant replay or paper action.
