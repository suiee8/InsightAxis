# Perpetual replay coverage · 13 December 2026

**12 of 20 market and interval combinations now have some paired observations across eligible eras.** Eight scored in the original recent window and four in the separate early studies. None qualified for activation. The [registered recovery results](interval-recovery.json) and [funding checks](interval-funding-checks.json) accompany the [original price replay](PRICE-REPLAY.md).

## Recent window

All 20 registered combinations were rerun unchanged. Each of BTC, ETH, gold and silver produced 220 pairs on 5m and 59 on 15m. All 12 longer combinations had insufficient history at the frozen December 12 exclusive cutoff. The browser independently returned No trade for all 20 selections and verified 56 candidate previews.

For each contract, the December 12 daily archive requests returned HTTP 404. The bounded REST fallback recovered all 288 five-minute candles and cross-checked 24 hourly, six four-hour and one daily bar against their native intervals. Those 1,152 parent bars and 124 longer bars are staged locally and excluded from the original frozen trial. The table shows the best possible continuous coverage through December 12 inclusive, starting November 1 UTC.

| Interval | Original bars per market | Including staged day | Short of minimum 1,049 | First possible settled decision on the 49-bar schedule, UTC |
| --- | ---: | ---: | ---: | --- |
| 1h | 984 | 1,008 | 41 | 2026-12-14 19:00 |
| 4h | 246 | 252 | 797 | 2027-04-25 04:00 |
| 1d | 41 | 42 | 1,007 | 2029-09-17 00:00 |

The minimum covers 1,000 input candles, one bar before entry and 48 settlement bars. The frozen engine starts at candle 120 and advances by 49, so its first decision meeting the warm-up requirement is candle 1,002. The table assumes 1,051 uninterrupted candles with complete receipts. These dates concern a first observation only and do not imply a passing study.

## Early replay

The one-time authorization raises the registration count from 223 to 229 for six separate BTC and ETH comparisons. The holdout from March 1, 2025 through October 31, 2026 UTC remains excluded from acquisition, warm-up, features and outcomes. Gold and silver perpetuals have no eligible earlier era. Spot history cannot substitute for them.

The inventory checks whole eligible months from September 2019 through February 2025 against verified five-minute parents and the native intervals consumed by each analysis. A mismatch resets continuity. The new worker consumes explicitly timestamped 1h, 4h or daily rows and checks the engine fingerprint, cadence and calendar. It preserves the [registered pricing checks](PRICE-REPLAY.md). Each fold spans the greater of 120 days and 36 disjoint 49-bar windows rounded up to whole days. This yields 120, 294 and 1,764 days respectively.

| Contract | Interval | Longest run in bars | Opportunities | Comparable pairs | Reference fills | Stop diagnostic fills |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| BTC | 1h | 23,376 | 109 | 109 | 18 | 0 |
| BTC | 4h | 5,844 | 39 | 33 | 0 | 0 |
| BTC | 1d | 974 | 0 | 0 | 0 | 0 |
| ETH | 1h | 9,528 | 109 | 109 | 14 | 1 |
| ETH | 4h | 2,382 | 39 | 35 | 1 | 0 |
| ETH | 1d | 397 | 0 | 0 | 0 | 0 |

Pairs include abstentions worth zero. The four-hour pairs include only one comparable reference fill. Seven excluded windows had missing funding marks. Bounded requests for the exact same windows confirmed all 168 marks were missing. Three additional windows had a funding event inside an exit candle with uncertain ordering. No proxy mark or assumed exit ordering was used.

No arm comparison met the required 30 fills per arm. No classifier qualified. Guarded actions remain zero. The 12 unavailable confirmatory comparisons retain raw and adjusted p = 1 across 6,080 Holm slots. No outcome was pooled across instruments, timeframes or eras.

## Reproduction

From the repository root on Windows, use the local verified archive and receipt cache, the API environment, Node dependencies and the running local preview. Prior frozen files and local databases must remain in place. Reruns verify existing trial identities and reject changed inputs. The final command saves ordinary Analyze snapshots without submitting trades.

```powershell
$env:PYTHONPATH='scripts/research;apps/api/src'
apps/api/.venv/Scripts/python.exe scripts/research/price_replay.py
apps/api/.venv/Scripts/python.exe scripts/research/interval_inventory.py
apps/api/.venv/Scripts/python.exe scripts/research/interval_replay.py
apps/api/.venv/Scripts/python.exe scripts/research/audit_intervals.py
apps/api/.venv/Scripts/python.exe -m pytest -q scripts/research/test_interval_recovery.py scripts/research/test_price_replay.py scripts/research/test_stop_replay.py scripts/research/test_phase24.py
node scripts/e2e/analyze-matrix.mjs --perps
```
