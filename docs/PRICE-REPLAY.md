# Perpetual replay correction and execution audit

13 December 2026 · Development evidence only · All challengers disabled

The [corrected results and 65-proposal trace](price-replay-results.json) supersede the execution comparisons in the [original diagnostic](STOP-REPLAY.md). All eight prior runs were reproduced against their saved decisions and outcomes. Historical files, the live engine and the promotion policy are unchanged.

## Gold

The original long reference used 3,769.22 at decision time, a raw stop of 3,760.9878522181834 and TP1 of 3,786.39. The strictly subsequent open was 3,760.99. The stop rounded to the very same 0.01 tick as that open. The old reference accepted an untradeable risk distance of about 0.00215 USDT. Dividing round-trip friction by that distance gave 4,202.65R in costs.

The [corrected runner](../scripts/research/price_replay.py) rejects this entry before settlement. It checks the original and tick-rounded levels at decision and fill on both arms. Stops and targets round to the nearest registered tick with half ties rounded up. Risk and reward must each span at least one tick. The ATR, reward/risk and friction constraints apply on both arms, with the EWMA floor on the volatility arm. The gold reference also failed the original cost ceiling. This is an execution correction across the entire comparison, so differences from the old reference cannot be attributed solely to rounding.

## Why 22 of 65 filled

The original volatility stop and TP1 stayed fixed between the decision and the subsequent market open. The opening price changed the risk, reward, volatility floor and cost fraction. The audit recomputed every prior arm and required exact agreement before classifying a cancellation.

| Next-open result | Proposals |
| --- | ---: |
| Filled | 22 |
| Below volatility floor only | 25 |
| Below both volatility and half-ATR floors | 2 |
| Reward below risk only | 9 |
| Reward below risk and cost above 25% | 4 |
| Reward below risk and above five ATR | 1 |
| Reward below risk, above five ATR and cost above 25% | 1 |
| Above five ATR only | 1 |
| **Total** | **65** |

All 43 cancellations came from price revalidation. No missing funding or ambiguous outcome accounted for a cancellation. No stop was moved at the open to make a proposal qualify.

## Registered scope and results

The owner authorized 24 new IDs for this correction only, bringing the amendment total to 223. The [original design](MODEL-DESIGN.md) otherwise applies unchanged. The separate LedgerStore registers the entire scope before scoring. The frozen receipt manifest, engine, implementation hashes and input digests are checked on rerun. Neither era reads the interval from March 1, 2025 through October 31, 2026 UTC. Warm-up starts over after excluded partitions.

Recent price coverage is November 1 through December 11, 2026 UTC. Each cell shows comparable observations followed by reference and volatility diagnostic fills. Cash observations include skips. Counts across different chart intervals are workload totals and cannot be pooled as independent evidence.

| Market | 5m | 15m | 1h | 4h | 1d |
| --- | --- | --- | --- | --- | --- |
| BTC | 220 / 8 / 1 | 59 / 4 / 0 | Short | Short | Short |
| ETH | 220 / 5 / 1 | 59 / 6 / 0 | Short | Short | Short |
| Gold | 220 / 0 / 0 | 59 / 2 / 1 | Short | Short | Short |
| Silver | 220 / 2 / 1 | 59 / 2 / 0 | Short | Short | Short |

Each short interval needs at least 1,049 consecutive bars for 1,000 inputs, the strict next open and 48 settlement bars. The 41-day window provides 984 hourly, 246 four-hour and 41 daily bars per market. Each of those 12 trials recorded insufficient history and zero scored opportunities. The four earlier reruns below use only February 2024 through February 2025, excluding October 2024 and January 2025.

| Earlier market | 5m | 15m |
| --- | --- | --- |
| BTC | 1,708 / 26 / 4 | 540 / 28 / 4 |
| ETH | 1,708 / 44 / 9 | 540 / 46 / 2 |

The largest volatility fill count was nine in any trial, below the 30 required per arm. No trial has three complete blocks or a qualifying calibrated classifier. The guarded arm remained in cash. The additional 48 unavailable confirmatory tests retain p = 1 under Holm across 6,068 slots. Diagnostic statistics carry no activation authority.

All 20 browser Analyze combinations returned No trade and all 56 previews passed the checks. Analyze continues to read the pinned evidence family. This research replay does not replace or recalibrate that family.

## Local verification

The local research directory must contain the original verified input arrays, engine bundle, registrations and outcomes. Raw market files and databases stay local. Run from the repository root on Windows.

```powershell
$env:PYTHONPATH='scripts/research;apps/api/src'
apps/api/.venv/Scripts/python.exe scripts/research/price_decisions.py
apps/api/.venv/Scripts/python.exe scripts/research/price_replay.py
apps/api/.venv/Scripts/python.exe -m pytest -q scripts/research/test_price_replay.py scripts/research/test_stop_replay.py scripts/research/test_phase24.py
node scripts/e2e/analyze-matrix.mjs --perps
```

The final command uses the running local application and saves ordinary analysis snapshots. It never submits an order.
