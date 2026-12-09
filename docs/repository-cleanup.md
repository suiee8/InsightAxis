# Historical repository cleanup and Phase 10 entry points

This record documents the earlier release preparation and archive tooling. See [project status](../PROGRESS.md) for current release checks.

## Active Phase 10 files

Run the application and evidence tools from the repository root. The nested `InsightAxis-phase-10/` tree was a tracked copy of the application with its own manifests, lockfiles, Dockerfiles, tests, and research scripts. Of its 382 files, 352 were byte-identical to root files, 28 differed, and two had no root counterpart. The cleanup keeps the current root application, reconciles the research safeguards, and removes the nested checkout. The duplicate's historical contents and its draft data-eligibility amendment remain available at Git commit `fffcba2` ([private snapshot reference](provenance-commit-map.md#originals-without-a-rewritten-counterpart)). The draft changed which receipts could block the benchmark, so that rule was excluded from the active reader.

| Purpose | Active location |
| --- | --- |
| Archive import | [Sequential importer](../scripts/evidence/binance_import.py) and [parallel entry point](../insightaxis-binance-parallel.py), both using the root parser |
| Read-only archive and Parquet audit | [Audit command](../scripts/evidence/audit_import.py) and [data instructions](phases/phase-10-data.md) |
| Registered experiment and prior attempts | [Protocol](EVIDENCE-PROTOCOL.md), [trial register](EVIDENCE-TRIALS.csv), and [attempt ledger](EVIDENCE-ATTEMPTS.csv) |
| Historical results and current status | [Results](phases/phase-10-results.md), [recovery report](phases/phase-10-recovery.md), and [edge status for all configurations](EVIDENCE.md) |
| Registered reproduction source | Git commit `e40364731c98` |

The attempt ledger accounts for 21 reported prior attempts. The full 21-configuration runner now stops before opening evidence because 42 total attempts would exceed the 30-trial cap. The cached-result reader checks the strategy ID and fingerprint before reuse, and the benchmark reader explains receipt-format mismatches. The registered dates, costs, inputs, significance thresholds and holdout gate are preserved. The complete 10.3 results still lack an independent reproduction, and all 21 configurations remain **Unvalidated**.

## Fixed and verified

| Area | Result |
| --- | --- |
| Checkout | Incorporated the upstream root parallel importer at `15f1af1510c4`. The root lockfiles and workspace paths resolve without a nested project. The old directory name is ignored to prevent accidental re-addition. |
| Native setup | The manifest and launcher now match the locked test toolchain's Node versions. Recommend Node 24 LTS. First launch uses `npm ci` and locked uv sync. Verified a clean npm install and local startup. On Linux, stopping the launcher now releases both ports by terminating the child process groups. |
| Collection and settings | Fixed the ledger's React lint error and handled failed resolve requests without displaying undefined counts. Saved analyses show presence, since the overview only checks for one saved item. The ledger distinguishes its calibration threshold from evidence-backed edge status. Removed two unused values. |
| Test suite | 129 web unit tests and 11 targeted Phase 10 fixture tests passed. The latter cover blocking a fresh grid before data access, legacy receipt diagnostics, and rejecting mismatched cached results. |
| Build and browser | Root lint, Python Ruff, workspace type checks, Next production build, and Compose configuration passed. Headless Chromium verified the Collection ledger refresh, HTTP error recovery, and navigation to Backtest and AI settings. The API health check ran with live providers disabled. |
| Dependency and documentation checks | npm reported zero known production advisories. Every checked relative Markdown file target resolved. Git whitespace checks passed. |
| Docker | Both images built after mounting the cloud CA as a BuildKit secret for dependency installation. The plain cloud build had failed with `UnknownIssuer` from PyPI. An isolated Compose project passed API health, the production home page, and an authenticated web-to-API ledger request. The test used fresh temporary volumes and disabled live exchanges. |

## Remaining work and how to handle it

1. **Phase 10 reproduction.** Keep the Windows evidence store and its audit. If the earlier run files still exist, recover the generated `results.json`, `trial-run.json`, `results.md`, and original pre-holdout receipts and logs. Compare them with the recorded code and input hashes. Binance's misaligned hourly closes and missing candles are confirmed source defects, so another import of the same archives cannot clear the registered check. Review any proposed change to the protocol and trial budget before executing a new grid. [Recovery report](phases/phase-10-recovery.md)
2. **Windows setup.** Install Node 24 LTS, then run `npm ci` and `npm run dev` in the root checkout. If uv cannot replace `apps\api\.venv`, close processes using it or point uv at a separate environment with PowerShell's `$env:UV_PROJECT_ENVIRONMENT = Join-Path $env:LOCALAPPDATA 'InsightAxis\venvs\api'`. Run the same setup again from that terminal. The Windows-specific process shutdown path was outside the Linux smoke check.
3. **Docker certificate trust.** On a machine with standard certificate trust, use the normal `docker compose build`. If its package requests fail with `UnknownIssuer` behind a managed HTTPS proxy, obtain the provider's trusted CA bundle. Mount it as a BuildKit secret in the dependency installation steps and set `SSL_CERT_FILE` for uv and `NODE_EXTRA_CA_CERTS` for npm in those steps. Keep TLS verification enabled and the CA out of image layers. The cloud verification used a temporary Compose override for that purpose.
4. **Live integrations.** On the target machine, start the stack with its normal providers, confirm the API health response, and check that a live chart receives historical bars and new prices. If provider access fails, check that the required REST and WebSocket destinations are reachable before changing application code. The smoke checks here used local data and fixtures. Live exchanges, AI credentials, and push delivery still need verification where they will be used. [Providers](providers.md)
5. **Dependency maintenance.** npm marks the locked ESLint 9 release deprecated. Move to a supported release in a dependency update that checks compatibility with the pinned Next.js ESLint config and runs lint with the updated lockfile.
6. **Public release.** Resolve the tracked third-party template and derivative asset rights before making the repository public. The cleanup removes the duplicate checkout from the active tree and retains Git history. [Release blockers](../PROGRESS.md#release-blockers)

## Four-asset release

The app now uses Binance BTC and ETH spot and XAU and XAG USDT perpetuals. Historical reports retain their original rosters. The live app does not fetch retired markets or create new verdicts, replays, alerts or paper watches for them.

The release worktree starts at the checked GitHub main revision and does not bring in the divergent local branch or the private historical frontend. A complete backup of the original checked-out revision was verified before the local cleanup. The inactive preview builds and test caches in the existing quarantine are regenerable. The Windows execution policy rejected their permanent deletion. Mixed data, saved results, receipts, the holdout, and original workspace edits were preserved.

Four real exchange streams returned timestamped events. The metals passed backend relay reconnection and closed-candle reconciliation against REST. Production browser checks covered the four Atlas and planner choices and legacy browser selections. Funding-backed metals research follows a separate preregistered experiment.

The release replaces three files whose digests were still in the retired visual list on GitHub main. Six such blobs already exist in its historical ancestry. The planned GitHub cleanup preserves existing history.
