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

## Volume delta and liquidation coverage

For each aggregate trade, a buyer who is the maker implies an aggressive sell. The difference between aggressive buy and sell base quantity gives volume delta. Aggregate trades can differ from raw trades. The DuckDB `volume_flow` view reports differences against both kline taker-buy base volume and total base volume. It requires complete hourly aggregate coverage with structurally clean daily archives and a discrepancy no greater than 0.5% of kline base volume or 1e-8 base units, whichever is larger. Delta and cumulative volume delta are null where coverage or reconciliation fails. CVD restarts after a time gap or a failed reconciliation. Exact reconciliation is an audit result, and the tolerance is a declared data-quality choice.

To import liquidation snapshots, supply `--dataset liquidationSnapshot --liquidation-window START END` with the inclusive/exclusive dates of the observed archive listing. Both the import and audit accept the same window. Use `--start` and `--end` to enclose that window if it falls outside the default archive period. Snapshot availability has not been verified here. The audit labels the explicitly requested window and its missing days. The benchmark protocol does not use liquidation snapshots.

## Verification

The first archive request for the full 11,052-partition plan stopped at the cloud proxy with HTTP 403 on 2026-11-25. The environment's restricted access configuration does not list `data.binance.vision`. Zero real partitions were imported. Archive coverage, volume agreement on live files, available liquidation dates, throughput and disk usage remain unverified.

Local ZIP fixtures checked archive paths, January 2025 spot microseconds, gaps and duplicates, SHA-256 enforcement, resumability, aggressive buy and sell volume, reconciliation and CVD, and the DuckDB audit. App and engine suites were unchanged since `ca3ff8e` for this step.
