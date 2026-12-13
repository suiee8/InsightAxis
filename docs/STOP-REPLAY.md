# USD-M volatility stop replay, 13 December 2026

**Historical run.** Use the [corrected replay](PRICE-REPLAY.md) for execution results. This page preserves the original gold anomaly for reconciliation.

**Disabled. No demonstrated edge.** The [eight registered comparisons](stop-replay-results.json) produced 5,376 disjoint-within-trial opportunities, 5,367 comparable pairs including skips, and 22 comparable volatility-stop fills. The most in any one trial was nine. Each arm needs at least 30. The data cannot establish that the different stop improves execution.

## Data recovery

The importer reads only bounded partitions. It excludes the entire period from 1 March 2025 through 31 October 2026 UTC, including from warm-up and settlement. It leaves the previous report and trial register untouched. Each receipt or REST response is checked against its stored hash and request scope. Funding rates are compared with verified monthly archives when available. December is a partial month with bounded REST receipts. No candle proxy replaces a missing funding mark.

| Input window, inclusive | Contract | Marked settlements | Complete OI days | Missing OI days |
| --- | --- | ---: | ---: | ---: |
| Feb 2024 through Feb 2025 | BTC | 1,182 | 31 | 363 |
| Feb 2024 through Feb 2025 | ETH | 1,182 | 31 | 363 |
| Nov 1 through Dec 12, 2026 | BTC | 126 | 30 | 12 |
| Nov 1 through Dec 12, 2026 | ETH | 126 | 30 | 12 |
| Nov 1 through Dec 12, 2026 | Gold | 252 | 30 | 12 |
| Nov 1 through Dec 12, 2026 | Silver | 252 | 29 | 13 |

These totals include existing receipts. The additional December 12 data contributed 18 marked settlements and 864 accepted OI observations. The silver endpoint supplied 287 of 288 rows. The missing 20:20 UTC point also returned empty on a separate bounded query. The daily archive was unavailable. Historical REST requests outside the available window returned HTTP 400. No reversal, interpolation, partial day or instrument substitution was accepted. Older historical funding records without marks remain unusable. OI availability is audited at decision time and never backfilled into the model.

Price scoring ends before December 12 UTC. The new day is context only. October 2024 and January 2025 failed native checks in both crypto markets. Whole mismatched partitions were excluded and all rolling state restarted after each gap. The recent window contains just 41 price days. No trial has three intact 120-day blocks.

## Stop diagnostic

The [approved design](MODEL-DESIGN.md) left nine of 200 amendment slots. Eight are used here, bringing the total to 199. The isolated local LedgerStore registers one contract, interval and era per comparison before scoring. The recent comparison covers all four markets at 5m. Earlier crypto also has 15m coverage. The longer intervals and other variants were not tested in this experiment.

The reference is the frozen resampled engine with a 1,000-bar window. At 49-bar spacing, retain the reference side, TP1 and invalidation. Use three complete UTC days of 5m realized variance with the preceding close and 0.94 EWMA decay. Scale by the 48-bar duration and take the square root. Round stops outward at the registered precision and apply the volatility distance, 0.5 to 5 ATR limits, minimum 1R and maximum 25% cost share at decision and fill. Use the strictly subsequent open, stop first, signed funding, 10 bp fee and 2 bp slippage per side, plus a double-friction run. Exclude uncertain funding and ambiguous outcomes from pairs.

The diagnostic asks what the geometry alone would have done. The separately scored gated arm abstains on every opportunity because there is no eligible calibrated classifier. No diagnostic can become a trade. Missing confirmatory tests receive p = 1 throughout the enlarged 6,020-slot Holm family. Descriptive intervals and unadjusted diagnostic statistics have no promotion role. No existing test was re-scored.

| Era | Market | Interval | Pairs | Reference fills | Valid stop proposals | Stop fills | Stop net R per opportunity | Double-cost R |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recent | BTC | 5m | 220 | 48 | 3 | 1 | -0.00590 | -0.00725 |
| Recent | ETH | 5m | 219 | 50 | 2 | 1 | -0.00539 | -0.00622 |
| Recent | Gold | 5m | 219 | 63 | 0 | 0 | 0 | 0 |
| Recent | Silver | 5m | 219 | 47 | 1 | 1 | 0.00692 | 0.00490 |
| Early | BTC | 5m | 1,705 | 394 | 14 | 4 | -0.00218 | -0.00278 |
| Early | BTC | 15m | 539 | 149 | 10 | 4 | 0.00019 | -0.00125 |
| Early | ETH | 5m | 1,706 | 418 | 25 | 9 | -0.00035 | -0.00142 |
| Early | ETH | 15m | 540 | 157 | 10 | 2 | 0.00162 | 0.00118 |

Only 65 of 1,450 reference signals passed initial stop geometry and costs. The apparent relative advantage mostly reflects avoiding reference trades. In gold the reference filled at 3760.99 with an unrounded stop at 3760.987852, less than one tick away. The cost denominator produced 4,202.65R in friction. The resulting drawdown exceeds 100% and is economically uninterpretable. The original observation remains in the audit. No winsorization, retrospective selection or reference retuning was applied.

## Verification

The final browser run passed all 20 perpetual chart combinations and 56 previews. All remained No trade. The chart uses the pinned development report and existing one-ATR previews. The independent replay has no activation path.

From the repository root on Windows, with the API environment and local archive receipts available, run these in order. The local input and trial directory is `data/quant-research/safe-volatility`. The audit checks the frozen code and input hashes, per-trial row digests, disjoint settlement windows and recomputed pair statistics.

```powershell
$env:PYTHONPATH='scripts/research;apps/api/src'
apps/api/.venv/Scripts/python.exe scripts/research/safe_context.py
apps/api/.venv/Scripts/python.exe scripts/research/stop_replay.py
apps/api/.venv/Scripts/python.exe scripts/research/audit_stop_replay.py
node scripts/e2e/analyze-matrix.mjs --perps
```
