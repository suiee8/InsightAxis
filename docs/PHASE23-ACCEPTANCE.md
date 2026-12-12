# Phase 23 acceptance record

**Unvalidated: paper trading only. No model enabled.** Review the [trial report](MODEL-REPORT.md), [coverage](MODEL-COVERAGE.md) and [decisions](DECISION-RECORD.md) together.

## Follow-up on 13 December 2026

The [recovery audit](MODEL-RECOVERY.md) supersedes the original trial counts and convergence findings below. All four eligible retries scored. The new report has 436 registered attempts, 18 scored attempts and no enabled model. All 20 market and interval combinations returned disabled status for all 16 entries.

## Verified locally in the original run

- Windows research runtime used the existing pinned [uv lock](../apps/api/uv.lock) and [npm lock](../package-lock.json). No new runtime dependency was required. Package and licence inventory is in the [design](MODEL-DESIGN.md).
- The local registry contains 432 trials. The digest-checked report gave 16 disabled model entries for each of 20 contract and interval combinations. Fourteen trials produced primary loss comparisons. The rest lack eligible inputs or failed fitting or data checks. The 1,432-test correction retains unsupported comparisons. ETH weekly HAR improved QLIKE against naive by 0.21901 over 342 observations but lost 0.032356 against EWMA. No challenger reached paired replay.
- Nine research tests passed, including synthetic GARCH persistence, OU half-life, filtered HMM recovery and prefix invariance, classifier calibration, embargo, multiplicity, excluded dates before network access and archive reconciliation. The HMM dependency emitted NumPy deprecation warnings.
- 108 targeted API tests passed across the perpetual, replay, quant study, shadow learning, API and ledger suites. Cases include simultaneous stop and target, adverse gaps, both directions, limit expiry, costs, missing funding, calibration support, fresh versus stale cache, forged positive plans and idempotent journal isolation. The completed replay test was also rerun with explicit assertions that live breakdown and calibration remain empty.
- Web TypeScript passed. Two web tests checked ranking, sizing and route exposure. The root validator selection passed 72 tests across four matched files, including rejection of invented figures.

## Timing and memory

[Edge fixture](../scripts/e2e/phase23.mjs) used the actual React verdict controls, server analysis function, chart overlay store and canvas primitive. It served synthetic 1,000-bar BTC 5m data through intercepted browser requests. Seven clicks each at 1440, 768 and 390 CSS pixels measured from click through animation frames. The test exercised preview, risk and reward zones, context groups and canvas changes on toggle. The forecast band and passing geometry were tested with controlled inputs.

| Run | Clicks | p95 | Maximum | Node RSS before clicks | Highest sampled RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial passing run | 21 | 81.4 ms | 156.5 ms | 169.94 MiB | 228.20 MiB |
| Final rerun | 21 | 106.3 ms | 299.9 ms | 164.23 MiB | 202.41 MiB |

These measurements include the bundler and Playwright driver in the Node process. They exclude browser memory, Next middleware, actual API transport and database latency. The separate offline model worker peaked at 211.07 MiB excluding coordinator and Node. Incremental offline RSS and deployment-wide memory remain unverified. The final root-level Phase 23 working files totaled 44,436,649 bytes excluding subdirectories and source archives.

## Limits

The archive cutoff is 12 December 2026 UTC exclusive. The import skipped the protected range before retrieval. No holdout was opened for an integrity check. The [coverage table](MODEL-COVERAGE.md) records missing 2019 history, native disagreements, partial derivatives and the 41-day eligible metals window. Model kernels and fixed-cutoff trials do not provide automatic refits on an arbitrary new dataset. Missing funding publication receipts block classifier evaluation. The short common history blocks PCA. Longer spot metals coverage remains outstanding.

No qualified model artifact, new active shadow study or positive journal trade exists. The current server passes no forecast into the selector and rejects a positive snapshot. A future qualifying family will require a separately verified scoring adapter and prospective study before positive plans can be tracked. No live exchange or full production click-to-render SLA was tested. No approval file was used.

## Repeat the targeted checks

From the repository root with the locked research group and API test dependencies installed, run the following in PowerShell. The browser fixture defaults to installed Edge and supports `IA_BROWSER_CHANNEL`.

```powershell
$env:OMP_NUM_THREADS = "1"
$env:OPENBLAS_NUM_THREADS = "1"
$env:PYTHONPATH = "apps/api/src"
data/quant-research/runtime/Scripts/python.exe -m pytest -q scripts/research/test_phase23.py scripts/research/test_perp_archive.py
apps/api/.venv/Scripts/python.exe -m pytest -q apps/api/tests/test_perp_models.py apps/api/tests/test_replay.py apps/api/tests/test_quant_studies.py apps/api/tests/test_shadow_learning.py apps/api/tests/test_api.py apps/api/tests/test_ledger.py
node_modules/.bin/vitest.cmd run packages/agent/test/validator.test.ts
node_modules/.bin/tsc.cmd -p apps/web --noEmit
node scripts/e2e/phase23.mjs
Push-Location apps/web
../../node_modules/.bin/vitest.cmd run src/server/perp-plan.test.ts
Pop-Location
```
