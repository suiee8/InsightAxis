# Phase 10.1 public-data import

The evidence store is separate from the live chart cache and ledger. The default archive window is 2021-10-01 through 2025-12-31 UTC. The first year is available for warmup. BTCUSDT and ETHUSDT have 1h, 4h and 1d spot and USD-M perpetual klines, daily aggregate trades from both markets, monthly perpetual funding, and daily USD-M metrics including open interest. BNB, XRP, SOL, ADA, DOGE, TRX, LINK, LTC, BCH and AVAX have spot 4h and 1d klines. All quotes are in USDT. The list was chosen from long-listed liquid pairs and is subject to survivorship bias. [Binance archive formats and timestamp notes](https://github.com/binance/binance-public-data)

## Import and inspect

From the repository root, use the existing API environment. The examples below launch a job with its output redirected to an ignored directory. Re-run the same command to resume. The import prints one line for each partition and processes one symbol, one archive and at most 100,000 CSV rows at a time. Only the current compressed archive is staged. Keep free disk space for the retained Parquet data. The full job’s throughput and disk usage have yet to be measured.

Bash

```bash
mkdir -p data/evidence
POLARS_MAX_THREADS=2 uv run --project apps/api python -u scripts/evidence/binance_import.py > data/evidence/import.log 2>&1 &
tail -f data/evidence/import.log
```

Windows PowerShell

```powershell
New-Item -Type Directory -Force data/evidence | Out-Null
$env:POLARS_MAX_THREADS = "2"
Start-Process uv -ArgumentList @("run", "--project", "apps/api", "python", "-u", "scripts/evidence/binance_import.py") -RedirectStandardOutput "data/evidence/import.log" -RedirectStandardError "data/evidence/import-errors.log"
Get-Content data/evidence/import.log -Wait
```

A second writer cannot open the DuckDB store while the first job is running. Read the audit after the writer has exited.

```sh
uv run --project apps/api python scripts/evidence/audit_import.py > data/evidence/import-audit.json
```

Add `--symbol BTCUSDT --market spot --dataset klines` for a smaller first run. An archive 404 is recorded as missing and checked again on restart. An available Binance SHA-256 must match before publication. The receipt distinguishes checksum-verified archives from those whose checksum URL returned 404. It also records the archive digest, Parquet digests, coverage and integrity counters. The integrity audit includes expected versus observed coverage, duplicates or ID reversals, timestamp reversals, archive boundary discontinuities, malformed or unusually precise decimals, invalid OHLC/volumes, and large price moves. Large moves are review flags. No candle is synthesized. Convertible duplicate or out-of-order rows are retained for diagnosis. Consumers must reject structurally invalid inputs. A missing metrics field stays null.

## Import staged Binance archives

If the cloud proxy blocks Binance, download the official ZIPs and their `.CHECKSUM` files on a machine that can access Binance. Mirror the paths below the archive's `/data/` directory. For example, place the BTCUSDT hourly ZIP at `data/binance-mirror/spot/monthly/klines/BTCUSDT/1h/BTCUSDT-1h-2021-10.zip`, with its checksum next to it.

```sh
uv run --project apps/api python scripts/evidence/binance_import.py --list-archives > binance-archive-urls.txt
uv run --project apps/api python -u scripts/evidence/binance_import.py --archive-dir data/binance-mirror
```

The first command lists the official URLs without downloading files. Use the same date, symbol and dataset filters for both commands if importing a subset. The second command imports without network access and requires a matching checksum for each staged ZIP. A missing file pauses at that partition. After staging it, re-run the same command. Previously imported partitions resume from their receipts. Where Binance supplies an archive without a checksum file, use the direct importer so it can check and record the origin's HTTP 404.

You can run the direct importer and the benchmark locally if that machine has archive access. Use the [development run and review instructions](phase-10-results.md) after the import and audit.

## Volume delta and liquidation coverage

For each aggregate trade, a buyer who is the maker implies an aggressive sell. The difference between aggressive buy and sell base quantity gives volume delta. Aggregate trades can differ from raw trades. The DuckDB `volume_flow` view reports differences against both kline taker-buy base volume and total base volume. It requires complete hourly aggregate coverage with structurally clean daily archives and a discrepancy no greater than 0.5% of kline base volume or 1e-8 base units, whichever is larger. Delta and cumulative volume delta are null where coverage or reconciliation fails. CVD restarts after a time gap or a failed reconciliation. Exact reconciliation is an audit result, and the tolerance is a declared data-quality choice.

To import liquidation snapshots, supply `--dataset liquidationSnapshot --liquidation-window START END` with the inclusive/exclusive dates of the observed archive listing. Both the import and audit accept the same window. Use `--start` and `--end` to enclose that window if it falls outside the default archive period. Snapshot availability has not been verified here. The audit labels the explicitly requested window and its missing days. The benchmark protocol does not use liquidation snapshots.

## Verification

The first archive request for the full 11,052-partition plan stopped at the cloud proxy with HTTP 403 on 2026-11-25. That environment blocked `data.binance.vision` and imported zero real partitions. Archive coverage, volume agreement on live files, available liquidation dates, throughput and disk usage remain unverified.

Local ZIP fixtures checked archive paths, January 2025 spot microseconds, gaps and duplicates, SHA-256 enforcement, resumability, aggressive buy and sell volume, reconciliation and CVD, and the DuckDB audit. Five tests passed, including two covering the staged archive and URL-list paths. App and engine suites were unchanged since `35313c99c5c4` for this step.

A later [official archive import and audit](phase-10-audit.md#archive-verification) succeeded for the documented sample through February 2025 and found candle, funding and metrics integrity gaps.

The current importer uses receipt format 2. It accepts finite scientific notation in official numeric fields and still flags values expressed with more than 18 decimal places. Use a new `--root` when importing after a format 1 run to keep the receipts and Parquet stores separate. The original Windows experiment is identified by commit `e40364731c98` and its recorded input hash.

The [parallel importer](../../insightaxis-binance-parallel.py) can resume a format-2 store from the repository root. Use the existing evidence directory on Windows and one importer process per store. The [repository cleanup report](../repository-cleanup.md) lists the active Phase 10 entry points.

## Full-window Windows import

The user supplied the final importer summary and excerpts from the audit for the default October 2021 through December 2025 UTC window. The Windows store at `<evidence-root>` accounted for all 11,052 planned partitions. The final invocation imported 1,975, resumed 9,016, and recorded 61 as missing.

| Dataset | Planned | Imported | Missing |
| --- | ---: | ---: | ---: |
| Klines | 1,632 | 1,632 | 0 |
| Funding | 102 | 102 | 0 |
| Aggregate trades | 6,212 | 6,212 | 0 |
| USD-M futures metrics | 3,106 | 3,045 | 61 |
| **Total** | **11,052** | **10,991** | **61** |

All 61 missing partitions are ETHUSDT USD-M daily metrics from 2021-10-01 through 2021-11-30 UTC. The audit excerpts flag two misaligned bars and one missing interval apiece for BTCUSDT and ETHUSDT spot 1h, plus outliers in some altcoin candle series. The funding audit reported interval flags for both perpetuals. The importer flags strict interval differences, and the benchmark checks the funding schedule separately with a one-minute timestamp tolerance. The Windows preflight stopped at candle validation before it reached the funding check.

A later read-only follow-up on the recovered Windows store is recorded in the [recovery report](phase-10-recovery.md#coverage-and-source-integrity): all 10,991 imported source checksums verified in the full receipt inventory, and all 8,815 imported pre-holdout Parquet partitions verified with zero corrupt or unverified partitions. The 61 missing partitions are the same ETHUSDT USD-M metrics archives. Full-window Parquet verification and aggregate-trade volume reconciliation were not run. The [earlier one-day reconciliation](phase-10-audit.md#archive-verification) remains the available evidence for agreement with kline taker-buy volume. No liquidation snapshots were part of this plan.
