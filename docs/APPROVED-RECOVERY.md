# Approved input amendment · 14 December 2026

The owner approved the separate silver reconciliation, the checksum-preserving open-interest reader and resolution of the nine silver forward quarantines in this conversation. This is permission to correct input validation. It confers no performance qualification, additional registrations, retroactive scoring or trading permission. The Phase 25 registration digest and the underlying trials, historical results, costs, decision windows, resolution rules, review dates and approval requirements are unchanged.

## Activated and verified

| Check | Before | After |
|---|---:|---:|
| December 13 XAG forward studies blocked | 9 | 0 |
| Phase 25 studies free of recorded session blocks | 23 of 32 | 32 of 32 |
| Forward decisions / settled / missed | 0 / 0 / 0 | 0 / 0 / 0 |
| Complete open-interest contract-days, November 1 through December 12 inclusive | 119 | 168 |
| Open-interest observations on that grid | 34,272 | 48,384 |
| Authentic marks present in seven historical funding probes | 0 of 168 | 0 of 168 |

The [prior check](forward-health.json) and [active verification](approved-health.json) cover the same registration IDs. All trial entries match apart from the nine cleared session blocks. The health report was taken at 07:32:32 UTC, December 14. The latter receipt binds the six amendment module hashes and contains the fresh funding request URLs, bounds and hashes. All seven responses matched the prior bytes. No substitute mark was used. Only the new reader has the additional open-interest observations. Registered counts remain frozen.

### Silver

[XAG-v1](../scripts/research/silver_v1.py) applies only to the pinned December 13, 2026 UTC XAGUSDT session. It verifies the original receipt and 16 input responses, the independently paginated minute requests, full grids, the [audit](blocker-audit.json) and [bounded trade receipts](silver-crosscheck.json). For each disputed candle, only minutes with trades set OHLC. Every child remains present in the volume totals. The native candle and each active minute must match the dated trade tape in price, volume and taker-buy volume. Empty minutes must have no trades. All 18 disputed 3m and nine disputed 5m candles passed. The same Binance origin cannot supply independent evidence of performance.

The reader returns a separate in-memory view for this day. Only the verified 3m and 5m gaps and the dependent 1m flag clear. No source candle or prior receipt changes. Other days retain the original checks. Additional conflicts require separate verified receipts. The [scheduler](../scripts/research/phase25_tick.py) verifies the amendment code and report and calls the [collector](../scripts/research/amended_collector.py). It uses the original capture, settlement and review implementation. The first eligible slot is December 21 at 00:03 UTC, 05:33 IST. A label needs its full horizon plus complete funding-day checks. No prior decision was reconstructed.

### Open interest

[OI-v1](../scripts/research/oi_v1.py) accepts only the four original USD-M contracts. It checks pinned base series, original archive checksums, Parquet or ZIP provenance, identity, dates, unique complete five-minute grids and exact equality to the recovered permutation. Missing, duplicate, off-grid, negative or nonfinite observations and collisions fail closed. The correction covers November 1–12 for all four and December 12 for XAG. The [output fingerprints](oi-v1.json) cover 12,096 observations per contract. Consumers use series(symbol, as_of) with UTC epoch milliseconds. No value after as_of is returned. The end is December 13 exclusive. Existing frozen models continue using their registered inputs.

### Checks and limits

The scheduled task ran successfully. The local evidence API showed no Data unavailable silver rows and enabled remained false. An isolated missing-tape test reblocked exactly the nine XAG studies. Seventeen targeted tests passed, covering time bounds, input corruption, empty minutes, registration drift and forward timing. Ruff passed on the changed modules.

Keep the local research data and trade receipts available. The repository contains fingerprints and audit reports, not a replacement for local evidence. Run these read-only commands from the repository root to inspect current health and reproduce the open-interest summary.

```powershell
Get-ScheduledTaskInfo -TaskName 'InsightAxis Phase 25 Evidence'
apps/api/.venv/Scripts/python.exe scripts/research/forward_health.py
apps/api/.venv/Scripts/python.exe scripts/research/oi_v1.py
```

Keep the account logged in, system awake and time synchronized for scheduled captures. The current results establish input coverage only. Independent history, demonstrated positive expectancy, settled prospective results and promotion still require actual observations and the original criteria. No new model was fit, no holdout was accessed and no owner promotion file was created.
