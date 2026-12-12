# Phase 23 public inputs

Source review on 12 December 2026. The [coverage report](MODEL-COVERAGE.md) counts verified archive inputs and identifies the local manifest. This study remains **Unvalidated: paper trading only**.

## Reproduce the development import

Run from the repository root. The cutoff is exclusive. Keep the data directory local. A successful import does not grant rights to republish the data.

```powershell
uv run --locked --project apps/api python scripts/research/perp_archive.py --until 2026-12-12
uv run --locked --project apps/api python scripts/research/perp_funding.py --until 2026-12-12
uv run --locked --project apps/api python scripts/research/perp_coverage.py --until 2026-12-12
```

- [Binance public archives](https://github.com/binance/binance-public-data) provide dated USD-M klines, funding rates and metrics. The importer uses the public ZIP and matching CHECKSUM under the exact futures/um path. The [funding history endpoint](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History) is a secondary rate, timestamp and mark check on eligible months. A local REST hash alone cannot certify an archive. A 404 refers to the requested archive or checksum. It does not establish a contract launch date.
- Whole partitions live under `data/quant-research/phase23`. Each format-2 receipt records product, bounds, retrieval time, source URL, checksum, Parquet digests, counts and quality flags. The manifest binds parents and accepted intervals. The scheduler rejects unsupported products, malformed bounds and any overlap with the exclusion window **before access**. Preserve prior A1 exclusions. Never open a legacy mixed history database for this import.
- Source order, duplicate rows, edge gaps, missing fields and invalid OHLCV remain visible. A flagged day of metrics cannot supply a model feature. Open interest and distinct top-trader, global account and taker ratios retain their archive definitions. The archive timestamp alone does not prove when a metric became public. Keep contemporaneous values out of historical decisions without a publication receipt.
- Coarse views use the existing UTC aggregator over complete 5m parent partitions. Compare native timestamps and OHLC exactly, and base and taker volumes to relative tolerance 1e-10 and absolute tolerance 1e-8 for floating-point sums. Never reconstruct missing finer rows from coarser data. A failed comparison excludes that derived interval and partition.

## Metals and trading hours

XAU/USDT:USDT and XAG/USDT:USDT are Binance perpetual contracts with their own price basis, funding and continuous trading. The off-hours flag uses the [Dukascopy reference trading schedule](https://www.dukascopy.com/swiss/english/forex/forex-trading-accounts/link/) and the [US holiday schedule](https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/). It models a New York 17:00–18:00 daily break, Friday 17:00 through Sunday 18:00 closure and the published holiday break from 13:00 on November 11 and 26. It is a scheduled reference feature, not a statement about actual exchange uptime. Outside the reviewed calendar, return unknown. Never count closed spot hours as missing perpetual bars.

No longer spot series passed the source checks. No values were imported from the following candidates.

| Source | Finding and disposition |
| --- | --- |
| [Dukascopy terms, section 3](https://www.dukascopy.com/swiss/english/legal-pages/terms-of-use/) | Prior express written consent is required for automated website acquisition. No such consent was established. No scraper or indirect mirror was used. |
| [LBMA historical prices](https://www.lbma.org.uk/prices-and-data/lbma-precious-metal-prices) | Historical benchmark tables require a licensed portal. A benchmark fixing also differs from a continuous session quote. |
| [HistData FAQ](https://www.histdata.com/f-a-q/) | Lists both XAU/USD and XAG/USD. Could not establish two independent, permitted and date-bounded feeds with matching session and quote conventions. |
| [FXCM public samples](https://github.com/fxcm/MarketData) | Separate order, sentiment and volume samples cannot validate an independent gold and silver spot price series. |

Any future spot admission needs permitted retention and use, exact dated bounds, vendor and instrument identity, bid/ask convention, timezone, session calendar, independent source comparison and hashed receipts. Keep spot financing, dated futures expiry/roll and perp funding distinct. Only a separate volatility or regime study can use spot. No proxy enters a perpetual trade label.
