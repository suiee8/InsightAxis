# Phase 11 opening audit

The audit compares the final Phase 11 brief with checkout `159ac9b`. Earlier screenshots came from a synthetic acceptance store. They establish UI behaviour on fixtures. This checkout has no local copy of the full Windows DuckDB evidence or paper database.

| Surface | Displayed fields and source | State and cause |
| --- | --- | --- |
| Dashboard | Chart, indicators, last price and freshness come from the candles and streaming APIs. Watchlist symbols are local preferences. The evidence panel reads replay/paper counts, R, drawdown, Sharpe, exposure and regime counts from the shared stats API. | Chart depends on provider coverage (A). The repo does not ship replay or paper records for a fresh install (A/B). The watchlist lacks the requested descriptive columns (D/F). |
| Atlas | Catalogue, asset labels and venue availability use the catalogue UI and quote/search APIs. | Catalogue exists. No market evidence panel (F). |
| Analyze | Engine verdict, facts, plans and overlays come from Analyze. Setup and confidence slices come from the replay breakdown. Edge labels come from the ledger trust gate. | Requires a fresh verdict and a matching replay (A). Same-period B0/B1 comparison and exact gate progress are not wired (F). |
| Collection | Saved verdicts and layouts come from the verdict API and local preferences. Rows, confidence calibration, outcomes, provider comparison, setup groups and paper curve come from ledger/evidence endpoints. | Needs recorded and resolved trades (B). Source filtering, rich record provenance and CSV are incomplete (F). |
| Backtest | The strategy runner and analyst replay have separate controls and responses for results, trades, risk and provenance. The market evidence panel reads the shared stats service. | Manual controls can currently read unverified bars. Cost stress and saved, bounded replay coverage for all imported markets are incomplete (C/F). |
| AI Models | Provider state, test results, limits, usage and credentials status use the AI API. Market evidence uses the shared stats service. | Provider list and usage are empty until configured and used (B). Per-model outcome comparison depends on saved and resolved verdicts (F). |
| Evidence / Data Health | No dedicated pages at audit time. Phase 10 conclusions and archive coverage are in the tracked reports. | Missing routes and wiring (F). |

A = insufficient history, B = insufficient live logging, C = separate stats surface, D = thin engine output, E = uninformative empty state, F = missing wiring.

## Data inventory and order

The audited Windows store has 10,991 imported of 11,052 planned partitions. Binance spot BTCUSDT and ETHUSDT have 1h, 4h and 1d candles, plus those intervals for their USD-M contracts. Ten more spot USDT pairs have 4h and 1d. The stored plan runs October 2021 through December 2025 UTC. The 61 missing ETHUSDT futures metrics ZIPs, four frozen A1 spot 1h exclusions, unmeasured aggregate-trade reconciliation and survivorship bias remain disclosed. [Phase 10 data](phase-10-data.md) · [Protocol](../EVIDENCE-PROTOCOL.md)

The cloud has a previously checksum-verified independent source cache through February 2025, including 1,312 candle partitions. It also has an unrelated application OHLCV cache. Use the existing verified partitions for a bounded pre-holdout seed after checking the receipt window. Leave the Windows archives and the sealed window alone.

Work order: close the archive gate, statistics and paper gaps, add and wire Evidence/Data Health and other surfaces, then seed and verify the real-data pages. Keep the existing source, model, and trust contract intact.
