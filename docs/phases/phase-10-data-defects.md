# Phase 10.1b — data defect diagnosis and proposed A1

**Status: diagnosis and proposal only. No code, source data, receipts, Parquet files, or results were changed. No strategy trial or holdout data was read.**

## Confirmed candle defects

The pre-holdout audit covers complete monthly partitions from 2021-10-01 through 2025-03-01 exclusive. Its saved JSON is recorded in the [recovery report](phase-10-recovery.md#coverage-and-source-integrity) (SHA-256 `bdb4779d3f84c5b865954d5b902915a775a77c4f3897d84a55142b53c6725206`). It reports four misaligned bars and two missing intervals in the registered BTCUSDT and ETHUSDT spot 1h inputs. The bar open times are aligned; the defect is in the recorded close time, not the open time.

| Symbol | Interval | Monthly partition | Affected UTC bar | Defect and count | Archive / REST corroboration |
| --- | --- | --- | --- | --- | --- |
| BTCUSDT spot | 1h | 2021-12 | 2021-12-24 04:00 | One `close_time` early by 5,637 ms: observed `04:59:54.362`, expected `04:59:59.999`. No gap, duplicate, or structurally invalid OHLCV in this partition. | Verified monthly ZIP SHA-256 `b01133a69b22aa7904742a06a892ff3811152377f61e23977051a937afe2fbaa`; [Binance REST klines](https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&startTime=1640314800000&endTime=1640322000000&limit=10) returns the same close time. No clean authoritative replacement was found. |
| ETHUSDT spot | 1h | 2021-12 | 2021-12-24 04:00 | One `close_time` early by 3,841 ms: observed `04:59:56.158`, expected `04:59:59.999`. No gap, duplicate, or structurally invalid OHLCV in this partition. | Verified monthly ZIP SHA-256 `7cec67435b94112e7d1a8ec45b4d0167735102d12cb8649699aedf5018b09a80`; [Binance REST klines](https://data-api.binance.vision/api/v3/klines?symbol=ETHUSDT&interval=1h&startTime=1640314800000&endTime=1640322000000&limit=10) returns the same close time. No clean authoritative replacement was found. |
| BTCUSDT spot | 1h | 2023-03 | 2023-03-24 12:00–14:00 | One `close_time` early by 1,218,353 ms: observed `12:39:41.646`, expected `12:59:59.999`; one missing 13:00–14:00 candle. The 12:00 row is a flat, zero-volume row; its OHLC is structurally valid. No duplicate was reported. | Verified monthly ZIP SHA-256 `7f2afb8e0179a57ac31eab5205660298ba5eb77039ac2e21aef9b715ff3d06ce`; [Binance REST klines](https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&startTime=1679655600000&endTime=1679666400000&limit=10) returns the same truncated row and goes from 12:00 to 14:00. No authoritative 13:00 candle or clean 12:00 close was found. |
| ETHUSDT spot | 1h | 2023-03 | 2023-03-24 12:00–14:00 | One `close_time` early by 1,216,938 ms: observed `12:39:43.061`, expected `12:59:59.999`; one missing 13:00–14:00 candle. The 12:00 row is a flat, zero-volume row; its OHLC is structurally valid. No duplicate was reported. | Verified monthly ZIP SHA-256 `90d268be1e0d39f7411f88ca3c0f21fe110fee7ff3c1dd054555e1fea6e22d8d`; [Binance REST klines](https://data-api.binance.vision/api/v3/klines?symbol=ETHUSDT&interval=1h&startTime=1679655600000&endTime=1679666400000&limit=10) returns the same truncated row and goes from 12:00 to 14:00. No authoritative 13:00 candle or clean 12:00 close was found. |

Across the pre-holdout kline audit: **4 misaligned close times, 2 missing 1h intervals, 0 duplicate-timestamp flags, and 0 structurally invalid OHLCV flags.** The 2023 missing hour and truncated zero-volume rows are present in both official sources; neither can be repaired by timestamp conversion. No timestamp-unit or misaligned-open-time defect was found in the recovered benchmark arrays.

## Other archive flags (not established candle defects)

The same pre-holdout audit raises four `price_jumps_over_50pct` review flags and one `large_intrabar_range` flag. These are threshold alerts, not evidence by themselves of malformed OHLC or an incorrect candle. The structural OHLCV checks did not flag these rows. The archive scan is the corroboration available here; these four price changes and the range flag were **not independently checked against REST**, so they are not proposed as exclusions.

| Symbol | Interval | Month | Receipt alert | Count | Registered period |
| --- | --- | --- | --- | ---: | --- |
| SOLUSDT spot | 1d | 2022-11 | Price jump over 50% | 1 | Train |
| XRPUSDT spot | 1d | 2023-07 | Price jump over 50% | 1 | Train |
| BCHUSDT spot | 1d | 2024-03 | Price jump over 50% | 1 | Train |
| TRXUSDT spot | 1d | 2024-12 | Price jump over 50%; intrabar range over 2× | 1 of each | Validation |

No post-2025-03-10 prices, trades, or performance were inspected. The 2025-03 monthly partition crosses the holdout boundary and is not classified in this report.

## Timestamp-unit finding

Binance's [public-data README](https://github.com/binance/binance-public-data#spot) documents that SPOT timestamps from 2025-01-01 are in microseconds. This is a source-format change, not a bad candle. The frozen importer at `e40364731c98` already uses the date-aware `timestamp_us` conversion for SPOT records, and the recovered input validator checks the corresponding close-time unit. The original snapshot contains normalized SPOT 4h/1d inputs through the pre-holdout boundary; no unit mismatch was reported. It contains no SPOT 1h inputs, so there is no original 1h row to unit-check. Existing ZIP-fixture tests cover the microsecond format, but no checked-in REST-parity test was found.

The independent pre-holdout candle scan also identified outlier alerts in the daily series listed above. These alerts are separate from the documented timestamp-unit conversion and are not currently classified as invalid OHLC.

## The 84 missing original spot-hourly receipts

The frozen input plan expects **42 monthly partitions per symbol × 2 symbols = 84** `klines/spot/{BTCUSDT,ETHUSDT}/1h` receipt keys, from 2021-10 through the 2025-03 partition. The March 2025 partition is only needed through the pre-holdout cutoff, 2025-03-10 exclusive. The recovered original format-1 receipt export has 1,515 rows and **zero** keys for these 84 spot-hourly partitions.

The recovered `run-phase10-windows.py` runs the evaluator against the existing `phase10-inputs` snapshot; it does not import these partitions. At commit `e40364731c98`, `check_receipts` inspected flags for receipts already present but did not compare the receipt set to the expected keys. The evaluator's actual strategy arrays include 4h and 1d candles, plus USD-M 1h candles for funding-price proxies; it does not load spot 1h candles. Thus the hourly receipts were absent from the snapshot rather than present with zero rows, and the old preflight silently skipped their absence. The original import/access log is unavailable, so the exact operator or import-plan reason they were omitted cannot be established.

## Registered windows and result exposure

The registered split is archive warmup 2021-10-01–2022-10-01, train 2022-10-01–2024-05-17, validation 2024-05-17–2025-03-10, and sealed holdout from 2025-03-10. The two 2021-12 hourly defects are in warmup; the 2023-03 hourly defects are in train.

| Finding | Relation to the 21 reported results |
| --- | --- |
| The 2021-12 and 2023-03 spot 1h defects, and the absent 84 spot 1h receipt keys | No registered configuration executes on spot 1h. The receipt-completeness requirement nevertheless covers these keys, so the original run was accepted with incomplete registered coverage. These specific spot 1h rows were not loaded into any of the 21 strategy simulations or their hashed input arrays. |
| Four daily price-jump alerts and the TRXUSDT daily range alert | These dates are inside train or validation. The affected daily series are direct inputs to B0-1d, B1-DON-1d, B1-EMA-1d, B2-EW-1d, B2-IV-1d, B3-1d, and H1–H6-1d. H3-4h also consults each instrument's daily series for its higher-timeframe alignment filter. Other 4h configurations make decisions from their 4h series; these daily flags do not by themselves establish an effect on those results. These remain unconfirmed outlier alerts, not proven defects. This is input-window exposure, not a claim that a particular trade was triggered by an alert. |
| Documented SPOT microsecond format from 2025-01-01 | Normalized 4h/1d SPOT data lies in validation through 2025-03-10 exclusive and is used by the registered runs. The frozen parser already applies the documented unit conversion; no unit defect was identified in the recovered arrays. |

The hourly defects alone do not prove that the reported strategy calculations used bad hourly prices. They do prove that the original receipt set did not satisfy the registered complete-input check. Separately, the listed daily alerts overlap strategy inputs but have not been established as defective. The historical results remain unvalidated and were not numerically rerun.

## Protocol Amendment A1 proposal — for approval only

1. **Document and test the lossless timestamp normalization.** For SPOT source timestamps dated on or after 2025-01-01, convert the documented microsecond fields to the evaluator's canonical time representation using the existing date-aware rule. Apply it uniformly to all SPOT symbols, applicable intervals, and periods; leave OHLCV values unchanged. Before reuse, add deterministic unit cases against checked-in Binance REST kline fixtures on both sides of the cutoff. The existing ZIP parser already implements the rule; the test should verify parity, not introduce a strategy or data-dependent exception.
2. **Declare the unrepairable windows up front.** The archive and REST results agree on the defects, so no authoritative clean value is available for these whole monthly source partitions:
   - `klines/spot/BTCUSDT/1h/2021-12-01`
   - `klines/spot/ETHUSDT/1h/2021-12-01`
   - `klines/spot/BTCUSDT/1h/2023-03-01`
   - `klines/spot/ETHUSDT/1h/2023-03-01`

   Proposal: record these four partition keys in one versioned exclusion manifest applied identically to every registered configuration. Exclude each entire monthly partition, not selectively chosen rows; keep all other input checks fail-closed. The daily outlier alerts above are not excluded unless an authoritative check establishes an actual defect. No other window is proposed for exclusion from the evidence currently available.
3. **Keep the experiment frozen.** Do not change the strategy rules, universe, splits, costs, thresholds, or 21 configuration IDs. After approval, create a new run ID, record the normalized input hash and exclusion-manifest hash, label the old outputs “run on invalid data, not evidence,” and append rerun records for the same 21 unique configurations. The attempt-budget implementation currently counts run attempts, so its handling of a second 21-run batch must be resolved explicitly before execution; do not silently rewrite the register or exceed the cap.
4. **Gate all future jobs.** After approval, make the shared data-quality gate reject replay, backtest, and stats jobs unless every required, non-excluded input has verified source and Parquet integrity, complete/aligned timestamps, unique rows, and valid OHLCV. The error must identify the symbol, interval, partition/window, and reason. A hash-valid but structurally defective archive must still fail.
5. **Leave aggTrades reconciliation deferred.** It is not an input to these benchmarks. Keep the existing one-day reconciliation as limited evidence, and defer broader aggTrades-to-kline/CVD reconciliation to BTCUSDT and ETHUSDT only.

No part of A1 has been applied. Await approval before any code/data change, re-import, full Parquet verification beyond the already completed pre-holdout audit, or strategy rerun.
