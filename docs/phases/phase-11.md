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
