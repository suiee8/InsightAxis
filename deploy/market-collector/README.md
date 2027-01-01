# Private market collector

This standalone backend saves public Binance USD-M one-minute candles for BTCUSDT, ETHUSDT, XAUUSDT and XAGUSDT. It needs no exchange key. Keep the web project, ledger, evidence databases, model selection and order routes separate. The private function only runs from Vercel Schedules.

## Operations

Use this directory as a separate Vercel Hobby project. Link a private Vercel Blob store to Production. Deploy only this directory, with the locked npm dependencies. Never commit local Vercel credentials or upload the parent checkout. Run these commands inside the linked collector project.

```sh
npm ci --ignore-scripts
npm test
vercel deploy --prod
vercel schedules inspect market-history
vercel schedules invoke market-history
vercel schedules executions list market-history
```

The static schedule runs every 30 minutes UTC, with provider jitter. Each run fetches the prior 120 closed minutes, leaving a minute for finalization. It saves verified rows for available symbols and reports failure when any market is incomplete. Review failures in Vercel logs. No order, model or prospective study depends on this schedule. Disable the schedule in the project dashboard to stop collection.

Each private gzip JSON object holds a UTC millisecond range with an exclusive end, capture time, raw response digest per symbol and the first eleven Binance kline fields. The digest refers to the exchange response before removing the unused final field. Deduplicate by source, symbol and candle open time when reading overlapping snapshots. Flag discrepancies instead of mixing values. Never treat missing minutes as zero-volume observations.

Storage reuses 8,640 half-hour slots after 180 days. Writes are limited to 80,000 bytes per slot, at most 691.2 MB of current object payloads. There are at most 1,488 planned writes in a 31-day month, before retries or manual invocations. The Hobby plan has shared limits and can pause. Check [Schedules](https://vercel.com/docs/schedules) and [Blob](https://vercel.com/docs/vercel-blob/usage-and-pricing) before changing frequency or retention. Scheduled collection is best effort. A long outage can leave gaps.

## Private export

From a reviewed, linked checkout, retrieve the most recent 48 hours into the ignored data folder. Use an absolute local destination if deploying from a standalone directory.

```sh
vercel env run -e production -- node sync.js ../../data/cloud-minutes 48
```

The exporter checks each snapshot before writing and rechecks existing downloads. Increase the hour argument after extended downtime, up to 4,320 hours. Check the available read quota first. Store backups privately. Never read the cloud market history into a registered forward trial.

## Large historical trade download

From the InsightAxis root with the API environment active, run the following for up to 90 closed UTC days per batch starting on or after 2026-11-01. The second command can also fetch missing archives. Its end is exclusive.

```sh
python scripts/research/trade_history.py --start 2026-11-01 --end 2026-12-29
python scripts/research/trade_minutes.py --start 2026-11-01 --end 2026-12-29
```

The importer uses [Binance public archives](https://github.com/binance/binance-public-data) and their SHA-256 checksums. Allow several GB of free space. The ignored data/trade-history directory contains compressed aggregate trades, checksums, per-day Parquet minute summaries and a coverage report. The report's trades field counts aggregate records, each of which can represent multiple fills. The validator checks timestamps, sequence continuity, price, quantity, trade ID ranges and adjacent daily boundaries. It preserves minutes without records as gaps. Never combine spot, perpetual and broker quotes or use these files to backdate a decision.
