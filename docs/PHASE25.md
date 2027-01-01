# Phase 25 · Perpetual timeframe evidence

13 December 2026 · Development only · No activation

The [registered study](phase25.json) adds 32 paper comparisons to the previous 229 amendment registrations. The earlier 436 registry entries remain separate from that allowance. The expanded registry contains 697 distinct research trials. Both comparisons per new scope count in the enlarged 6,144-slot correction family. All 64 new comparisons remain unqualified with raw and adjusted p set to 1. The separate owner approval requirement remains in force.

## Results

The table counts valid paired opportunities including flat decisions. Zero means no comparable observation. No cell met the requirements for trading. Counts cover different development eras and overlapping calendar dates across markets and intervals. They cannot be pooled into a larger independent sample.

| Interval | BTC | ETH | Gold | Silver |
| --- | ---: | ---: | ---: | ---: |
| 1m | 1,115 | 1,115 | 1,115 | 938 |
| 3m | 371 | 371 | 371 | 213 |
| 5m | 220 | 220 | 220 | 220 |
| 15m | 59 | 59 | 59 | 59 |
| 30m | 20 | 20 | 20 | 11 |
| 1h | 109 | 109 | 0 | 0 |
| 2h | 0 | 0 | 0 | 0 |
| 4h | 33 | 35 | 0 | 0 |
| 6h | 0 | 0 | 0 | 0 |
| 12h | 0 | 0 | 0 | 0 |
| 1d | 0 | 0 | 0 | 0 |

The [original recent runs](PRICE-REPLAY.md) supply 5m and 15m. [Early recovery](INTERVAL-RECOVERY.md) supplies BTC and ETH 1h and 4h. The new trials add 5,680 pairs across 12 further combinations. Reference and volatility-stop fills are respectively 21 and 4 across the new scopes. The guarded arm always abstained. The first two scoring blocks have no observations for every new trial. All 44 Analyze selections returned No trade and 104 candidate previews. The 48 previews on newly exposed intervals lack approved native barrier studies. A descriptive rate from a different timeframe cannot stand in for one.

## Inputs and rules

Use Binance USD-M only. Development spans November 1 through December 12, 2026 UTC inclusive. Only the existing early runners can use the eligible earlier era. Deny the complete interval from March 1, 2025 through October 31, 2026 inclusive before requesting or opening market data. Scoring boundaries are calendar metadata and never authorize additional reads.

The new collector hashes bounded native REST responses, checks complete grids and compares separately paginated 1m responses. Both requests share an exchange origin. It reconciles 3m and 5m with 1m, longer native intervals with 5m, and 5m with prior verified history where available. Silver disagreed on November 8 and December 12 at 5m, and on November 8, November 29, December 6 and December 12 at 3m. The affected sessions are quarantined. All consumers of the 5m volatility input reset at its gaps. Silver retains 33 consecutive verified days at best, and 20 for 3m.

Funding records numbered 126 each for BTC and ETH and 252 each for gold and silver. Complete open-interest sessions numbered 30 each for BTC, ETH and gold, and 29 for silver. Missing open interest stays missing. The fixed EWMA stop comparison does not use it. The new replay uses the prior decision and execution checks, three full UTC volatility days, 1,000 input bars, 49-bar spacing, strictly subsequent open, 48-bar horizon and the existing cost, tick, funding and uncertainty gates.

## Operating the collector

### Recorder repair on 17 December 2026

The security update that replaced orjson changed five Python files used by the recorder. The Python and JavaScript lockfiles also changed. The prior identity check stopped at the first changed parent file. The 418 consecutive failed attempts occurred before scoring began. No trading decision was due.

The [runtime checker](../scripts/research/phase25_runtime.py) distinguishes the registered experiment from its current dependencies. It checks the exact original report and parent, requires the reviewed files, serializer, locked dependencies and numerical package versions, and verifies the engine bundle against the original or the reviewed parser-only build. The parser change uses fixed string searches for Markdown fences. The two bundles differ only inside extractJson and return the same resampled engine fingerprint. Existing registered bundles remain in place. Fresh builds require the patched digest. Neither path changes the registered results. The scheduler pins the checker and records its digest alongside the daily receipt. Unexpected changes still stop collection. Rebuilding now checks the bundle before installation. Do not update digests to silence a mismatch.

The [offline check](../scripts/research/phase25_verify.py) reproduced all 5,680 saved comparison rows byte for byte and all 32 trial results, without new downloads or writes to the journal. The existing scheduled task collected the four missing 16 December symbol-days and completed the subsequent verification at 07:02 UTC on 17 December. The health check then found 16 complete symbol-days, zero blocked trials and zero missed decisions. First eligible capture is 21 December at 00:03 UTC. A separate test using fresh data in a temporary folder did not enter the journal.

Run these checks from the repository root to reproduce the offline validation and read the live health report.

```powershell
apps/api/.venv/Scripts/python.exe scripts/research/phase25_verify.py
apps/api/.venv/Scripts/python.exe scripts/research/forward_health.py
apps/api/.venv/Scripts/python.exe -m pytest -q scripts/research/test_phase25.py scripts/research/test_phase25_runtime.py
```

### Collection schedule

The Windows task **InsightAxis Phase 25 Evidence** runs as the current interactive account, with a one-minute trigger, no overlapping instances and a 15-minute execution limit. Before the first forward window it skips work after completing the daily update. The account must be logged in and the machine awake with network access. Missed entries are never reconstructed. Each run can stage one missing complete symbol-day. Receipt conflicts block affected comparisons. Recovery requires preserving prior receipts and trial identities.

The first scoring windows start no earlier than December 21, 2026 UTC. Each trial freezes a warm-up anchor, embargo and three consecutive scoring blocks of the greater of 120 days and 36 complete 49-bar windows rounded up to whole days. First and last boundaries appear in the evidence table. Forward decisions are timestamped before the next open. Settlement waits for maturity and complete funding-day boundaries. No interim significance tests or automatic promotion are performed. A missing classifier keeps the policy disabled even if a diagnostic comparison eventually passes.

The authenticated read-only endpoint `GET /api/v1/learning/quant/evidence` requires a canonical perpetual symbol and accepts an optional timeframe. The app rejects stale or corrupted snapshots. The table separates development counts from forward collection and withholds unsupported metrics. All receipts, journal entries and local databases remain under the ignored data directory. Git contains the study specification and aggregate results.

## Reproduction

From the repository root on the original Windows checkout, with the preserved ledgers and verified receipts, run the [legacy verification](INTERVAL-RECOVERY.md) first. Keep the forward worker idle during manual replay. The registration routine checks prior identities, scope, data digests and code before reusing trial IDs. Store pressure or integrity failure requires investigation. Do not delete old evidence to force a rerun.

```powershell
$env:PYTHONPATH='scripts/research;apps/api/src'
$env:OPENBLAS_NUM_THREADS='1'
apps/api/.venv/Scripts/python.exe scripts/research/phase25_replay.py
apps/api/.venv/Scripts/python.exe scripts/research/phase25_forward.py
apps/api/.venv/Scripts/python.exe -m pytest -q scripts/research/test_phase25.py
node scripts/e2e/analyze-matrix.mjs --perps
node scripts/e2e/phase25-evidence.mjs
Get-ScheduledTaskInfo -TaskName 'InsightAxis Phase 25 Evidence'
```

Use `scripts/install-phase25.ps1` only for first-time task installation. The browser tests require a running production preview and save ordinary analysis snapshots. They submit no orders.
