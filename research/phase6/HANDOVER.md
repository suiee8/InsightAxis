# InsightAxis | Phase 6 handover

**No call.** No historical candidate, no new rule search and no automated trading. The [nine-page report](InsightAxis-Phase6.pdf) includes all final cells, the cost screen and paired appendix. The [initial checkpoint](README.md) describes the original replay only. Later instructions preserved missing open interest and carried the full registry forward.

## Evidence and provenance

| Step | Commit | Evidence |
|---|---|---|
| Exact reproduction | ad524fa | [Archive checks](README.md) and [all original scores](../phase5c/scores.csv) |
| Sensitivity freeze | 1308228 | [Plan](sensitivity/PLAN.md) and [registration](sensitivity/registration.csv) |
| Sensitivity result | a3b9429 | [78 results](sensitivity/results/scores.csv), [changes](sensitivity/results/comparison.csv), [monthly OI](../stageA/monthly.csv) |
| Cost and power | 134569c | [All 16 screens](screen/screen.csv) and [monthly checks](screen/folds.csv) |
| Hypotheses | 0ad8804 | [Definitions](fixed/PLAN.md), [hashes](fixed/definitions.json) and [16 registrations](fixed/registration.csv) |
| Model and execution | 40ebd5d | [Frozen historical source](fixed/fixed.py) |
| Historical decision | 35ed312 | [Scores](fixed/results/scores.csv), [ledger](fixed/results/registry.csv), [months](fixed/results/periods.csv), [baselines](fixed/results/baselines.csv) and [paired results](fixed/results/paired.csv) |
| Paper freeze | 5cc2c0e | [Protocol](forward/PLAN.md) and [hashes](forward/manifest.json) |
| App | 75029a3 | No call, closed-candle guard, evidence panel and restricted explanations |

The prior ledger had 855 slots, including prior reserved and unavailable rows. The sensitivity added 78 and the final study added 16. The 228-slot comparison was confined to reproducing the original file. No previous run was edited. Historical sources end December 30, 2026 UTC.

## Reproduction

Use a free Colab CPU runtime with the unmodified private InsightAxis-Research tree. Keep the Phase 2 and 3 ZIPs and the original Phase 5, 5B and 5C folders at their archived paths. Run each standalone notebook in a fresh session. Each run creates a different output folder. A replication checks the registered tests and must not be selected as a replacement result.

1. [Original](original.ipynb) verifies 397 files and reproduces the original scores. The recovery timestamp is restored. The recorded SHA-256 matches exactly.
2. [Sensitivity](sensitivity/Sensitivity.ipynb) uses verified Phase 5C predictions. The [repair log](sensitivity/REPORT.md) documents the retained data gaps, common calendar draws and permutation prefix.
3. [Screen](screen/screen.ipynb) computes ex ante barriers without scoring any new rule. See [assumptions](screen/PLAN.md).
4. [Fixed evaluation](fixed/fixed.ipynb) checks the definition hashes, reconstructs the monthly model baselines, shocks future inputs, verifies daily parity and scores the registered cells. The 3-day model uses identical archived features at matching decision times with the scheduled-meeting flag recalculated for the longer hold.
5. Run the [paper notebook](forward/forward.ipynb) only for its scheduled current observation. It cannot reconstruct past decisions. It is not a historical reproduction step.

For local receipt checks, use the research Python environment from this folder. All market scoring took place on free Colab CPU.

```text
python check_delivery.py
python test_features.py
python sensitivity/test_calendar.py
python sensitivity/verify_results.py
python fixed/freeze.py check
python fixed/verify.py
python forward/test_forward.py
```

Report rendering uses Python with ReportLab 4.4.10 and report.py. The original receipt and the final release checksums are separate. The following new folders are inside the private research Drive.

- Phase6-original-replay-2027-01-01T14-54-04.087260Z
- Phase6-sensitivity-20270101-150114-137547
- Phase6-screen-20270101-150432-202735
- Phase6-final-20270101-150929-464708
- Phase6-paper-2027

## Remaining uncertainty

- The recovered OI inventory has no reliable first-publication evidence for many dates. No substitution was made. Unwind is particularly weakly observed. Blank bounds include any test with a bootstrap draw lacking priced calls.
- Source data and full prediction and null matrices remain private on Drive. The compact receipts were independently hashed locally. The full matrices have not been independently downloaded and re-scored.
- The app displays historical evidence for perpetual contracts, even where the live chart is spot. The web suite passed 279 tests and TypeScript checks in the shared checkout. The live site was not deployed or browser-tested. Other uncommitted work was excluded from these commits.
- Both paper seeds contained 2,556 daily bars. At initialization the time guard refused to log outside the decision window. The device-only observation is scheduled at 04:35 India time (23:05 UTC on the preceding date). The computer, Edge, Colab, public endpoints and Drive authorization must be available. A scheduled attempt cannot guarantee receipt. No live capture or twelve-month result has been verified. Never fill missed decisions after entry.
- Review after January 1, 2028 with no early promotion. At 52 occupied weeks, planning MDE is about 101 / 177 bp per BTC call and 136 / 237 bp per ETH call at one / three days. Fewer independent weeks or volatile outcomes increase those limits.
