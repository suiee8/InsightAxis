# Phase 10.3 development results

## Run status

The protocol and 21-variant grid were committed before running any Phase 10 strategy on market data. The Binance import hit a proxy HTTP 403 on the first archive request. The audit found 0 of 11,052 planned partitions imported. The runner stopped at the preflight data check. No benchmark ran on train, validation or holdout data.

| Trial | Fingerprint | Train | Validation |
| --- | --- | --- | --- |
| B0-1d | `3b618b68f2ae4604` | Blocked by archive access | Blocked by archive access |
| B1-DON-4h | `6e40b3d21aeeaa9c` | Blocked by archive access | Blocked by archive access |
| B1-DON-1d | `8cb247304751f3f2` | Blocked by archive access | Blocked by archive access |
| B1-EMA-4h | `e135b6f57049afce` | Blocked by archive access | Blocked by archive access |
| B1-EMA-1d | `cb86f28ef32d7779` | Blocked by archive access | Blocked by archive access |
| B2-EW-1d | `b7f6a130fdd53804` | Blocked by archive access | Blocked by archive access |
| B2-IV-1d | `6da3b2c234d9667b` | Blocked by archive access | Blocked by archive access |
| B3-4h | `c5c109591090c265` | Blocked by archive access | Blocked by archive access |
| B3-1d | `34c8c758cd8f3e0d` | Blocked by archive access | Blocked by archive access |
| H1-4h | `f59cfadc7af87603` | Blocked by archive access | Blocked by archive access |
| H1-1d | `b60360316ba38f02` | Blocked by archive access | Blocked by archive access |
| H2-4h | `96fcc16085d15d4e` | Blocked by archive access | Blocked by archive access |
| H2-1d | `78e21ce8601f9cfe` | Blocked by archive access | Blocked by archive access |
| H3-4h | `f9a4e17c14311c7d` | Blocked by archive access | Blocked by archive access |
| H3-1d | `856d68383c7c0b1a` | Blocked by archive access | Blocked by archive access |
| H4-4h | `399a4d4513641584` | Blocked by archive access | Blocked by archive access |
| H4-1d | `54c32e5c3f35c292` | Blocked by archive access | Blocked by archive access |
| H5-4h | `32cd495f8e102f03` | Blocked by archive access | Blocked by archive access |
| H5-1d | `84f0796d46a16341` | Blocked by archive access | Blocked by archive access |
| H6-4h | `f3b5675446ce9763` | Blocked by archive access | Blocked by archive access |
| H6-1d | `390e467a5bd3eac7` | Blocked by archive access | Blocked by archive access |

No validation comparison with B0 or B1 is available. Mean R and its confidence interval, DSR and PBO need completed market-data runs. There is no candidate for review yet. The final holdout is sealed and none of these approaches has demonstrated an edge in Phase 10. Earlier [Phase 9 results](phase-9.md) remain separate.

## Resume the registered development run

Once the Binance archive is reachable, complete the [import and audit](phase-10-data.md). Run the frozen evaluator from a clean checkout. Its read boundary is March 10, 2025 UTC and it stops after reporting train and validation. Start it as a separate process or background job. The full engine pass and its resource use have yet to be measured.

```bash
uv run --project apps/api python -u scripts/evidence/run_benchmarks.py > data/evidence/benchmarks.log 2>&1 &
```

The evaluator stores one checkpoint per configuration, an attempted-trial manifest, nominal daily return arrays, and train and validation reports under `data/evidence/development`. The report lists every registered configuration. The JSON includes asset and regime metrics, costs and fill-order sensitivities, DSR, PBO, and code, protocol and input hashes. The copied trial manifest can update the repository's trial register when there are real attempts. The last stage reports at most one candidate. Review that report and obtain approval before implementing or executing a holdout run.

## Verification

- Three import fixtures checked checksums, resume, integrity and volume reconciliation. Real archive schema and coverage remain unverified.
- Three statistics tests checked DSR against a high-precision independent calculation, CSCV against hand-ranked splits and the grouped block bootstrap on fixed inputs.
- Eight protocol tests covered next-open fills, stop-first and target-first ambiguity, gap stops, round-trip costs, funding, close-based exits, weekly momentum, embargo dates, selection and report serialization, and the evaluator's holdout input guard. All used synthetic fixtures.
- Ruff checks and formatting passed for the evidence scripts. The app and engine suites were not re-run, unchanged since `ca3ff8e`.
