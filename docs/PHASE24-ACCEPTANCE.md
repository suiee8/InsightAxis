# Phase 24 acceptance · 13 December 2026 IST

**Unvalidated: paper trading only.** No learned challenger demonstrated improved expected net R after costs. No live settings changed. No user decision or forward trade was created by the checks.

## Evidence

- [Amendment M-A1](MODEL-DESIGN.md) was committed as `f2bef9e` before retrieval or scoring. The empty HOLDOUT_USED marker remained at the repository root with the same SHA-256 before and after. The spent window was used only for the new development study. No frozen Phase 13–16 candidate was rescored. Only post-registration forward observations can confirm a new model.
- [Coverage](MODEL-COVERAGE.md) includes full-day counts, rejected intervals, reference price coverage and open-interest gaps. The local Phase 24 directory contained 315,229,755 bytes including input arrays, receipts, reports, checkpoints and the test seed at verification. Older artifacts remain separate.
- [Results](MODEL-REPORT.md) include 191 new registrations, with 627 in the combined registry. All 20 contract and interval scopes loaded the pinned report and the expected two or four directional alternatives. No classifier qualified for scoring on all folds. The 14-asset PCA fit was blocked by the four-contract intersection before adding peers. Seven Kalman fits passed numerical checks only. No qualifying paired strategy replay or prospective result exists.
- Twenty research tests passed, covering random-walk barriers on both sides with 1R and 2R targets, recovery, prefix invariance, purging and point-in-time eligibility. The synthetic unit-step walk uses exact barrier hits, so its infinite-horizon reference is one divided by one plus the target multiple. The 48-step simulation is checked within 0.03 over 3,000 paths per case.
- Eighty targeted API tests passed. Both manual directions were checked for expiry of requests, idempotence, strictly subsequent fills, entry gaps, adverse stop gaps, simultaneous touches, signed carry, fees, dossiers, attribution, calibration and absence from the engine and prospective tables. The completed replay test also checks live counters. Seven manual and perpetual tests were rerun after adding the calendar interval. The four web plan tests and TypeScript check passed.
- The manual worker waits for the full 48-bar horizon and attempts a verified funding schedule. It retries incomplete outcomes. If funding remains unavailable 12 hours after the horizon, it can record an exit with unknown net R. Unknown net and ambiguous rows remain visible but are excluded from the personal summary. The hit-rate interval uses Wilson. Mean net R uses the Phase 22 temporal sampler with 1,000 seven-day block draws after 30 occupied decision days. Overlapping discretionary decisions can still be correlated.

## Cached browser measurement

The [seed builder](../scripts/research/seed_phase24.py) verified the inventory, five BTC USD-M candle series and report. It used the last 1,000 5m bars ending at 12 December 2026 00:00 UTC exclusive and bounded secondary histories. An injected clock placed the request 15 seconds after that close. The first seed attempt included earlier secondary bars than the dashboard allows. The application rejected it. The corrected seed uses the existing dashboard floor.

The [Edge harness](../scripts/e2e/phase23.mjs) exercised the actual React controls, analysis function and canvas overlay. It checked automatic preview, lower-bound ranking, manual button, toggles and stale-frame rejection. Seven clicks at each of 1440, 768 and 390 CSS pixels measured from click through animation frames.

| Run | Clicks | p95 | Max | Initial Node RSS | Highest sampled RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Seeded | 21 | 238.1 ms | 424.9 ms | 165.29 MiB | 220.00 MiB |
| Final | 21 | 173.1 ms | 243.4 ms | 164.93 MiB | 234.67 MiB |

These measurements include the browser driver and bundling process. They exclude browser memory, live network, Next middleware and database latency. The browser intercepted requests including the manual write. Separate API tests used temporary databases. An actual exchange-backed manual trade was not created. Production latency, deployment-wide memory and forward performance remain unverified.

## Reproduce checks from the repository root

Use the locked research environment and local pinned artifacts. Run the seed and tests without starting a live service.

```powershell
$env:PYTHONPATH = "apps/api/src;scripts/research"
$env:OMP_NUM_THREADS = "1"
$env:OPENBLAS_NUM_THREADS = "1"
data/quant-research/runtime/Scripts/python.exe -m pytest -q scripts/research/test_phase24.py scripts/research/test_phase23.py scripts/research/test_recovery.py scripts/research/test_perp_archive.py
apps/api/.venv/Scripts/python.exe -m pytest -q apps/api/tests/test_manual_perp.py apps/api/tests/test_perp_models.py apps/api/tests/test_quant_studies.py apps/api/tests/test_shadow_learning.py apps/api/tests/test_replay.py apps/api/tests/test_api.py
node_modules/.bin/tsc.cmd -p apps/web --noEmit
data/quant-research/runtime/Scripts/python.exe scripts/research/seed_phase24.py
node scripts/e2e/phase23.mjs --seeded
Push-Location apps/web
../../node_modules/.bin/vitest.cmd run src/server/perp-plan.test.ts
Pop-Location
```

The original data sequence was `ma1_data.py`, `ma1_rest.py`, `ma1_inventory.py --prices`, then `ma1_inventory.py` under scripts/research. Retain the previous receipt tree. The model sequence was `ma1_models.py` then `publish_ma1.py`. The registry refuses an unexpected family and completed jobs reuse checkpoints. A changed source, timestamped receipt inventory or model implementation requires a new digest. Do not overwrite the frozen artifacts to force a rerun. Only nine additional registration slots remain under M-A1.
