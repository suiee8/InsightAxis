# Phase 6 | Step 1 audit in progress

No new hypothesis has been evaluated. No prior run is modified.

## Integrity and replay

Run these from the repo root in PowerShell with the research Python environment.

```powershell
$archives = (Get-ChildItem "$HOME/Downloads/Phase5C-20261231-201527*.zip").FullName
research/.venv/Scripts/python.exe research/phase6/verify.py $archives
research/.venv/Scripts/python.exe research/phase6/test_features.py
```

Both Drive exports passed all 397 SHA-256 comparisons, including 180 monthly prediction partitions and 192 training partitions. The pinned manifest is the one in [Phase 5C](../phase5c/manifest.json). Four synthetic tests exercise the archived functions directly. They cover closed hours, price windows, alignment, a future shock, availability, delay, expiry and feature scaling. The buyer-share transform is 3 × (2 × share − 1), funding uses 5,000 × fraction and premium uses 2,000 × fraction. The written 40%, 2 bp and 2 bp thresholds agree at stored precision. No threshold changed.

Run [original.ipynb](original.ipynb) in free Colab CPU with the original private Drive tree. It reads Phase 5C one partition at a time, retains the compact prediction panels for the original joint resampling, checks the two upstream files against archived hashes and uses the original 4,999 permutations plus identity. It checks score values before restoring the recovery timestamp. Only a successful comparison writes a timestamped Phase 6 replay folder. This is the original reproduction only.

## Verified original replay

Free Colab CPU wrote `InsightAxis-Research/Phase6-original-replay-2027-01-01T14-54-04.087260Z` with scores, source metadata and a hash manifest. All 397 source files matched. The archived checks recorded successful future shocks, price alignment and embargoes for 574 groups including 538 scored folds. These checks were read from the archive, not recomputed from raw minutes.

The first comparison inferred integer years from CSV while the scorer returned strings. Reading best_year as text and restoring the original recovery timestamp produced the exact SHA-256 below, including on Drive read-back. The local notebook incorporates that comparison fix and requires exact byte equality. The live session ran the comparison in a second cell.

`12f75ee81e0762d748abb41fbb56084c38a86158b35637423b41ace0aa106e10`

All 78 [scores](../phase5c/scores.csv), 135 controls and 702 paired comparisons were computed. Gate pass counts in order were 0, 0, 1, 0 and 0. No rule passed all five. The existing results remain unchanged.

## Missing publication evidence

The [existing Binance audit](../stageA/REPORT.md) covers the daily USD-M metrics archive through December 30, 2026. Its [monthly coverage](../stageA/monthly.csv), [daily timestamps](../stageA/daily.csv), inventory, hourly flags and parity table passed the Stage A manifest checks. These counts come from that archived audit. They do not claim a fresh download.

| Market | Months | Files | Valid endpoints | Timely releases | Changed hourly flags |
|---|---:|---:|---:|---:|---:|
| BTCUSDT | 84 | 2,312 | 2,309 | 275 | 0 |
| ETHUSDT | 84 | 1,856 | 1,856 | 276 | 0 |

The rebuild uses the first minute after the earliest evidenced modification of identical bytes, never before the daily close. Values expire after 72 hours from day end. For January 1, 2025 both markets have valid endpoints but a recorded delay of 998,120 minutes. The revisions cannot establish the values available the following day. Missing periods require contemporaneous public snapshots with verifiable release times. A typical delay applied to revised bytes would violate decision-time availability.

The [later ledger](../stageC/registry.csv) reaches 855 slots. The 228-test family belongs to the original reproduction. Reconcile the later ledger before registering any sensitivity or new trial to avoid a reset.
