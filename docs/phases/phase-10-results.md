# Phase 10.3 development results

## Run status

The protocol and 21-variant grid were committed before running any Phase 10 strategy on market data. The Binance import hit a proxy HTTP 403 on the first archive request. The audit found 0 of 11,052 planned partitions imported. The runner stopped at the preflight data check. No benchmark ran on train, validation or holdout data.

| Trial | Fingerprint | Train | Validation |
| --- | --- | --- | --- |
| B0-1d | `5371465db8e18030` | Blocked by archive access | Blocked by archive access |
| B1-DON-4h | `b90ec643560c0c3c` | Blocked by archive access | Blocked by archive access |
| B1-DON-1d | `358bf8a3bb2294ce` | Blocked by archive access | Blocked by archive access |
| B1-EMA-4h | `b5355e12e81f3f77` | Blocked by archive access | Blocked by archive access |
| B1-EMA-1d | `fe419a66f12ad309` | Blocked by archive access | Blocked by archive access |
| B2-EW-1d | `f814d602306551e4` | Blocked by archive access | Blocked by archive access |
| B2-IV-1d | `75c3e82e15c4c671` | Blocked by archive access | Blocked by archive access |
| B3-4h | `b048b510949e6bf8` | Blocked by archive access | Blocked by archive access |
| B3-1d | `cc56ed669f9c4047` | Blocked by archive access | Blocked by archive access |
| H1-4h | `422986f62e8a057e` | Blocked by archive access | Blocked by archive access |
| H1-1d | `ef2d6edc54b64fc0` | Blocked by archive access | Blocked by archive access |
| H2-4h | `fc9718578cc2b61b` | Blocked by archive access | Blocked by archive access |
| H2-1d | `b0ed44dcead518ea` | Blocked by archive access | Blocked by archive access |
| H3-4h | `2017e7d1ae3260a5` | Blocked by archive access | Blocked by archive access |
| H3-1d | `650d0faa99fb3c44` | Blocked by archive access | Blocked by archive access |
| H4-4h | `f1b61a8a9b41bd22` | Blocked by archive access | Blocked by archive access |
| H4-1d | `2eb79bc6c1e8bbe9` | Blocked by archive access | Blocked by archive access |
| H5-4h | `b1fda1b69a3f4c73` | Blocked by archive access | Blocked by archive access |
| H5-1d | `1ec9b63e94670859` | Blocked by archive access | Blocked by archive access |
| H6-4h | `b81ecd0a77cca3e6` | Blocked by archive access | Blocked by archive access |
| H6-1d | `d6c6dedbeaf3734d` | Blocked by archive access | Blocked by archive access |

No validation comparison with B0 or B1 is available. Mean R and its confidence interval, DSR and PBO need completed market-data runs. There is no candidate for review yet. The final holdout is sealed and none of these approaches has demonstrated an edge in Phase 10. Earlier [Phase 9 results](phase-9.md) remain separate.

## Resume the registered development run

Complete the [import and audit](phase-10-data.md) using direct Binance access or staged official ZIPs with verified checksums. Run the frozen evaluator from a clean checkout. Its read boundary is March 10, 2025 UTC and it stops after reporting train and validation. Start it as a separate process or background job. The full engine pass and its resource use have yet to be measured.

```bash
uv run --project apps/api python -u scripts/evidence/run_benchmarks.py > data/evidence/benchmarks.log 2>&1 &
```

The evaluator stores one checkpoint per configuration, an attempted-trial manifest, nominal daily return arrays, and train and validation reports under `data/evidence/development`. The report lists every registered configuration. The JSON includes asset and regime metrics, costs and fill-order sensitivities, DSR, PBO, and code, protocol and input hashes. The copied trial manifest can update the repository's trial register when there are real attempts. The last stage reports at most one candidate. Review that report and obtain approval before implementing or executing a holdout run.

## Verification

- Five import fixtures checked checksums, resume, integrity, volume reconciliation and staged ZIP ingestion. Real archive schema and coverage remain unverified.
- Three statistics tests checked DSR against a high-precision independent calculation, CSCV against hand-ranked splits and the grouped block bootstrap on fixed inputs.
- Eight protocol tests covered next-open fills, stop-first and target-first ambiguity, gap stops, round-trip costs, funding, close-based exits, weekly momentum, embargo dates, selection and report serialization, and the evaluator's holdout input guard. All used synthetic fixtures.
- Ruff checks and formatting passed for the evidence scripts. The app and engine suites were not re-run, unchanged since `ca3ff8e`.
