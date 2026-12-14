# Phase 27 follow-up · 14 December 2026

**Historical snapshot.** The subsequent [approved amendment](APPROVED-RECOVERY.md) admitted the recovered open interest in a separate reader and cleared all nine December 13 silver session blocks. Preserve this document and its receipts as the earlier comparison.

**Unvalidated · paper trading only.** The [original matrix](PHASE27.md) is a dated result. This review preserves the 261-registration limit, confirmation rules and frozen comparisons. No new study, promotion, trade, retroactive decision or holdout access.

## What changed

The two production Edge runs each covered all 44 USD-M contract and interval combinations. Times below are UTC. The [live receipts](blocker-live.json) record per-selection candle count, start, last open, observation time, book, reason codes, lower net bound, development and engine identifiers and input fingerprints. SHA-256 f27023624e89bfe15328b92895ad78b760766312a1fea352204050c6fe225b6c.

| Run | Stale | Evidence-qualified | Discretionary | No trade |
|---|---:|---:|---:|---:|
| 07:10:21–07:11:21 | 43 | 0 | 1 | 43 |
| 07:12:28–07:14:12 | 0 | 0 | 10 | 34 |

In the first run 43 exchange quote times were ahead of local observation time. Windows Time was stopped. The updated provider waits for a small lead within the existing four-second request deadline. A lead above 2.5 seconds or a still-future timestamp fails closed. No timestamp correction or extension of quote freshness. The Windows service configuration was left unchanged. A system administrator can check the time source and synchronize Windows Time if skew recurs. These are separate live observations, so prices and depth can change between runs.

BTC and ETH each displayed 1h, 4h and daily plans. Gold and silver each displayed 4h and daily plans. Of the 34 abstentions, 16 were cost-dominated by policy and 18 were other informational intervals. Cost and risk checks overlapped. No paper entries were submitted. The result counts are for these two passes only. The app journal includes repeat tests.

## Blockers and decisions

1. **Evidence-qualified policy remains unavailable.** No approved calibrated policy passed the frozen gates. The [registered support](../apps/api/src/insightaxis_api/ledger/replay_support.json) still has zero guarded fills. Continue the existing prospective studies. Require all original sample, block, cost, trust, uncertainty and multiplicity checks followed by the owner's separate approval file. No parameter search was run.
2. **Historical open interest recovered for diagnosis.** [Binance REST history](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Open-Interest-Statistics) has limited retention. For November 1–12 on four symbols plus December 12 on XAG, verified archive digests and exact contract identity were checked. Each of the 49 unordered sessions yielded exactly 288 unique, finite, nonnegative five-minute observations after permutation. All 14,112 values remain isolated in data/quant-research/blocker-audit. No duplication, filling or interpolation. The prior 30/30/30/29 accepted days in the 42-day [Phase 25 study](PHASE25.md) remain unchanged. This recovery covers those missing days only. For future adoption, approve a separately versioned reader that validates source and derived hashes, preserves the ordering flag, rejects any other defect and requires full grid equality. Do not replace existing receipts.
3. **Historical funding remains incomplete.** Seven fresh bounded [funding history](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History) responses for the early BTC/ETH windows were byte-identical to the prior receipts. All 168 events still lacked marks. Three separate ambiguous exit-order cases also remain unresolved. Recovery needs exact venue settlement marks and event ordering with auditable provenance. A candle close, index price or assumed fill cannot replace them. The [data audit](blocker-audit.json) records periods, per-request counts and hashes for funding and open interest. SHA-256 17b3f359d66ecba305c10103d83e04b6ca2818368b7338f47af2dae758653dc2.
4. **Metals history and silver quarantine.** The December 13 XAG day failed 18 of 480 three-minute and 9 of 288 five-minute comparisons. Every mismatch disappears when the OHLC calculation ignores empty minute candles and retains total volume and taker buy volume. A second check aggregated [Binance USD-M aggregate trades](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Compressed-Aggregate-Trades-List) for exactly those intervals. All 27 reconstructed bars matched native OHLC and both volume fields under existing tolerances. [Trade receipts](silver-crosscheck.json) include n, request bounds, native receipts and hashes. SHA-256 1a39b7953af2542c56269aa47433d6c3357a69adad5f73a745731f37daf1a4e2. The endpoints share an exchange and provide no independent performance evidence. The frozen collector checks every prior forward day. Waiting alone cannot clear its nine silver blocks.
5. **Expectancy is unproven.** Nine of ten selected plans had lower 95% conditional net bounds at or below zero. ETH daily was above zero but still had only 51 resolved observations, an empty first block and no usable funding sample in the [pinned development cells](../apps/api/src/insightaxis_api/ledger/plan_cells.json). An interval above zero on selected development data does not validate an edge. Preserve the warnings and collect future results without tuning to this sample.
6. **Regular calendar extended.** [Dukascopy reference trading breaks](https://www.dukascopy.com/swiss/english/forex/forex-trading-accounts/link/) use New York wall time across winter and summer. The [OPM holiday list](https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/) and extra possible special sessions are conservative full-date exclusions, not proof of venue closure. Confirm exception hours separately before allowing those openings. Update coverage before 2028. Binance listing status and liquidity are still checked independently.
7. **Prospective collection verified, settlement pending.** At 07:14:19 UTC the [read-only health check](forward-health.json) verified the registered code family, all 32 trial records, daily receipts and journal hashes. 23 were unblocked for the recorded day and nine XAG trials quarantined. There were zero decisions, zero settlements and zero missed slots. First scheduled decision is December 21, 2026 at 00:03 UTC (05:33 IST). The earliest 1m label horizon ends 49 minutes later. The collector also waits for a completed funding day. The journal cannot be accelerated or reconstructed. Keep the interactive account logged in, machine awake, clock synchronized and network available. Check storage and the task result regularly. This status does not predict future successful captures.

## Proposed approval scope

Authorize design and validation of a **separate version** of the silver empty-minute reconciliation and open-interest reader. For silver require matching original receipts, no missing minute bars, positive-volume children, exact original volume checks, a complete bounded trade tape and native agreement. Retain quarantine on any discrepancy. Keep every existing ID and result immutable. Any use in new confirmatory work requires separate pre-registration and registration authority before observing its results. No such change was activated here.

## Verification and operations

The production preview uses the next free local ports because the November Docker build on 3000 returned HTTP 404 for /trading. The working preview returned HTTP 200 at http://127.0.0.1:3001/trading with API on 8001. No containers or system services were reconfigured. Both 44-scope browser runs passed the matrix assertions. The focused Python run passed 27 cases covering calendar, quote handling, ordering, trade validation, tier and journal isolation, registration and forward timing.

Run the read-only check from the repository root in PowerShell. A nonzero task result, a missing receipt, unexpected missed slot or a new quarantine needs investigation before treating the collector as healthy.

```powershell
Get-ScheduledTaskInfo -TaskName 'InsightAxis Phase 25 Evidence'
$env:PYTHONPATH = 'scripts/research;apps/api/src'
apps/api/.venv/Scripts/python.exe scripts/research/forward_health.py
```

The data scripts blocker_audit.py and silver_crosscheck.py under scripts/research perform dated public requests and write isolated diagnostics. Their reports are snapshots. Rerunning them would refresh the timestamps and require a new receipt review.
