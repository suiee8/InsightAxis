# Phase 11 evidence surfaces

The pre-existing app had separate ledger and replay summaries. A fresh instance had no local replays or resolved paper positions. The Phase 10 Windows archives and trial results are separate from the application ledger. Phase 11 uses application replay and distinct prospective paper records. Phase 10's variant registry, holdout boundary and trust gate remain in effect.

## 11.2 Shared statistics and replay jobs

The typed `GET /api/v1/evidence/stats` response selects a market and keeps the latest bounded replay's out-of-sample trades separate from paper positions. Outcomes include net R, maximum cumulative drawdown in R, sample volatility in R, non-annualized trade Sharpe and a deterministic circular five-trade block-bootstrap 95% interval, time exposure based on the union of active trade intervals, and regime counts. Sharpe needs at least 30 outcomes and nonzero dispersion. Empty and unknown results remain explicit.

The application background replay accepts one market at a time in a process. The job uses the unchanged decisions and fee model of the existing application replay, with up to 400 bars per timeframe. Fetch and resolution requests share the server-enforced cutoff before 2025-03-10 UTC. Historical bars must be closed, aligned, finite, continuous and reach the last eligible bucket. Gaps, unsupported market sessions and insufficient history block the job. Jobs are process-local, while completed runs persist in the ledger. No registered Phase 10 variant was evaluated.

Verification includes the typed response contract, a fixture proving provider calls stop before the holdout boundary and boundary decisions are refused, and the existing web replay, engine golden and agent suites.
