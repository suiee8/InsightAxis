# insightaxis-api

FastAPI service for history, backfill, analysis engines, the agent, the verdict ledger and alerts.
Live prices do not flow through this service by default: the browser connects to exchange
WebSockets directly. See the root README for setup.

`IA_EVIDENCE_DIR` configures the read-only Phase 10 receipt and Parquet directory for Phase 11 full-history replay and bounded manual backtest. `IA_EVIDENCE_END` defaults to the complete-month boundary `2025-03-01`. Set `IA_DATA_DIR` separately for the writable app ledger. The archive routes refuse unsupported, missing, unverified, corrupt and holdout-spanning windows. The typed `/api/v1/evidence/stats` route serves the replay and prospective paper streams. `/api/v1/evidence/health` exposes coverage and verification metadata. See the [Phase 11 full-history report](../../docs/phases/phase-11-full-history.md).
