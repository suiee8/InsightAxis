# Autonomous paper research

Verified on 14 December 2026. [Audit data](phase28-verification.json) includes input digests, UTC periods, per-scope counts, funding probes, forward study status and the full browser matrix. Timestamps expressed as integers are UTC milliseconds. These results describe the check at that time.

## Operation

The local Learning page at http://127.0.0.1:3001/learning shows worker health, coverage and diagnostics. Use the local controls to pause, resume or queue a refresh. Refresh runs on a batch pass. Pause can permanently lose a scheduled forward decision. The browser and preview server can be closed while workers run. Keep this Windows user signed in with the computer awake, online and its clock synchronized. Task Scheduler resumes work on login. No credentials for trading are needed.

With the API virtual environment and the registered Phase 25 study installed, run the following from the checkout to install missing tasks and check their last results. The installer protects existing task ownership. Inspect the paths before moving the checkout.

```powershell
& ./scripts/install-phase28.ps1
Get-ScheduledTask -TaskName 'InsightAxis Phase*' | Get-ScheduledTaskInfo |
    Select-Object TaskName,LastRunTime,LastTaskResult,NextRunTime
```

* Phase 25 Evidence checks the registered schedule every minute. It collects and settles prospective decisions independently of the manual paper journal. The first scheduled slot is 21 December 2026 at 00:03 UTC (05:33 IST). All 32 studies showed zero captured, missed and settled at verification. Missed prospective decisions stay missed.
* Phase 28 pulse checks for fresh closed bars every minute across BTCUSDT, ETHUSDT, XAUUSDT and XAGUSDT perpetuals. It retains the latest native close per interval. Hourly checks include quotes, open interest and forward progress.
* Phase 28 batch runs every five minutes. It catches up oldest closed UTC days first, up to four contract days and four optional archive imports per pass. It rebuilds daily estimates and republishes after delayed archive arrivals. Historical funding rechecks run daily against pinned BTC and ETH windows. A changed response requires verification before admission.
* Local state lives under `data/quant-research/phase28`. The week and month files in `reports` are cumulative snapshots through an exclusive cutoff. The latest three daily backups cover forward SQLite and selected metadata on the same disk. They do not protect against disk loss. Raw data, worker state and backups stay local.

## Evidence boundaries

Analyze uses the frozen Phase 27 baseline plus separately verified sessions beginning 12 December UTC. Native interval checks, parent consistency, registered receipts and the approved silver exception still apply. A gap resets the sampling window. Each directional estimate uses resolved 2R barriers with a 48-bar horizon, sampling every 49 bars after warm-up. The random-walk prior has weight four. Costs assume 10 bp fee and 2 bp slippage each way. Funding gaps remain unknown. Volatility, cost and timing assumptions can differ from actual fills. Excursions include the full exit candle. Regime groups overlap and describe only the extension.

This process updates descriptive estimates. It does not train a new policy, reopen the 261 registrations, read the holdout, promote a tier or submit orders. Promotion still requires the existing registered evidence and owner approval file. Historical replay cannot supply prospective decisions.

## Verification and open issues

* Verified eight daily contract receipts for 12–13 December and 32 Binance daily archive digests covering aggregate trades, depth, mark and index prices. Each contract contributed 576 five-minute open-interest records. Funding counts were six each for BTC and ETH and twelve each for gold and silver. All eleven silver grids on 12 December remained excluded for a gap. The approved reconciliation covers 13 December only.
* The extension added one resolved observation, BTC 15m long at −1.1383 net R. This informational interval cannot produce a discretionary plan. Longer intervals need more full windows. Metals still lack sufficient independent evidence. The historical probe returned zero marks for 168 settlement records. Neither index nor candle prices replace them.
* The production browser matrix returned zero evidence-qualified plans, ten discretionary plans and 34 No trade results. BTC and ETH produced 1h, 4h and 1d previews. Both metals produced 4h and 1d previews. All other scopes had timeframe or cost-dominated restrictions. Nine previews had a nonpositive lower bound. ETH 1d alone had a positive development lower bound. No preview met the strict criteria. The final diagnostic refresh preserved all 88 side estimates.
* Targeted tests passed for 44 backend and research cases and 52 web cases. Type checking and production build passed. Edge verified the Learning panel at widths 1440, 768 and 390, the refresh action and cross-origin denial. All three scheduler tasks returned success. Long-term uptime, future data availability, forward settlement and profitability remain unverified.

## Recovery

Check last success, errors, backlog and storage on Learning. Fix connectivity or disk pressure first. The batch checks a combined 512 MiB research budget with an 8 MiB reserve and requires 256 MiB free on disk. Archive verified copies before managing storage. Never delete research receipts to bypass checks. Worker locks prevent overlapping runs and failed jobs back off for up to 30 minutes. Resume and queue refresh after restoring service.

Analyze checks the published digest and time before use, falling back to the previous valid version and then the pinned baseline. A successful batch can restore a corrupt current version from verified inputs. If a daily receipt fails verification, preserve the affected files and restore only a matching verified copy before retrying. Recover a damaged forward database only after pausing and preserving the original, checking the backup and reconciling any missing real-time decisions. Never backdate evidence.
