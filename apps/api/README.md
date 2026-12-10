# InsightAxis API

FastAPI serves instrument metadata, quote snapshots, market history, exchange relay, ledger, alerts, and backtests. It also manages optional AI provider configuration and credentials. The browser receives public Binance mini-ticker updates through its market worker. [Transport details](../../docs/providers.md)

Run the local stack with `npm run dev` from the repository root. To start only the API, use `npm run start:api`. The default health endpoint is `http://127.0.0.1:8000/health`. [Local setup](../../README.md#run-locally-without-docker) · [Access boundaries](../../docs/DEPLOYMENT.md)

Use `IA_DATA_DIR` for writable application data and `IA_EVIDENCE_DIR` for the separate read-only verified archive. The archive is used by full-history replay and bounded backtests. Archive reads require supported, verified, complete windows. `/api/v1/evidence/stats` serves evidence statistics and `/api/v1/evidence/health` reports archive coverage. [Verified archive setup](../../docs/phases/phase-11-full-history.md#verified-input-and-replay)

From the repository root, run `npm run test:api` for the Python suite.
