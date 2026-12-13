# Phase 27 · Plan quality and evidence

**14 December 2026 IST · Unvalidated · paper only**

## Verified outcome

The production Edge browser run between 20:53:33 and 20:54:22 UTC on December 13 saved 44 of 44 Binance USD-M snapshots. **0 Evidence-qualified, 6 Plan available (unvalidated, discretionary), 38 No trade**. The six were BTC and ETH on 1h, 4h and 1d. All six contained five ordered chart levels, a reward zone and a risk zone. The renderer uses semantic green and red. The test checked overlay data and panel content, not individual canvas pixels.

34 scopes were outside plan policy. The remaining four metal scopes were closed during the Sunday reference break. Overlapping codes across all 44 were COST_DOMINATED 16, TIMEFRAME 18, CLOSED 22, COST 24, RISK 4 and STALE 1. BTC 3m crossed a candle boundary during the request and was also outside policy. These results depend on the quoted market and time.

| Check | Earlier audit, 104 previews | Same live frames, 104 strict rows | New geometry, 88 directional rows |
|---|---:|---:|---:|
| Stop inside forecast distance | 104 | 104 | 0 |
| Cost limit exceeded | 62 | 64 | 48 |
| Risk range rejected | 0 | 0 | 4 |
| Verified strict barrier history unavailable | 104 | 104 | Separate development cells |
| Calibrated evidence unavailable | 104 | 104 | No calibrated claim |
| Qualified paired replay absent | 104 | 104 | No replay claim |

The strict branch still examines 1R alternatives on 5m and 15m and applies its original cost definition. The discretionary branch examines only 2R on each side. The requested TP1 minimum rules out 1R. Context-only rows are diagnostics with no selectable plan. No row gained strict eligibility. **Five of six** selected plans had a net interval reaching or crossing zero. ETH daily was the exception, based on just 51 resolved long observations, 26 hits, no known carry samples and an empty first block. That conditional development interval supplies no confirmation.

## Evidence boundary and data lineage

Commit 03dc628 replaced development_models.status with replay_support.status on the frame route. This removed the entire descriptive barrier list, including historical target rates, net intervals and fold information. It did not delete a subset of rows from the archive. Before Phase 27 the number of usable development observations served by that route was zero in every cell. The approved [M-A1 design](MODEL-DESIGN.md) allows the spent window from 2025-03-01 inclusive to 2026-11-01 exclusive for new development hypotheses. Only the descriptive generator consumes that history. No frozen evaluation was reopened. HOLDOUT_USED, approval rules, registered criteria and the 261-registration amendment budget remain unchanged. No new fits, trial registrations or rescoring.

The [generator](../scripts/research/phase27_descriptive.py) verifies parent file digests and exact UTC grids. It constructs 32 coarser cells from complete five-minute parents, keeps four 5m cells and uses separately cached native data for eight 1m/3m cells. The M-A2 parent rule follows the owner's instruction here. No separate signed M-A2 specification was located. Silver's November 8 quarantine propagates to every derived interval. The native 3m exclusions also cover November 29 and December 6. December 12 is outside this development cutoff. Windows restart across exclusions. No interpolation, cross-venue prices or proxy contracts.

| Resolved directional observations through December 12, 2026 exclusive | Long | Short |
|---|---:|---:|
| Available to Analyze before | 0 | 0 |
| Available after | 2,408 | 2,363 |
| Included from the spent window by decision date | 1,701 | 1,664 |
| From November 1, 2026 onward | 310 | 305 |
| With usable funding | 1,516 | 1,494 |

These totals count overlapping directions and intervals. They are not independent sample sizes. Gold 1m and 3m are prior-only on both sides. Registered comparisons are unchanged. Of 44 scopes, 24 have at least one paired opportunity and four have at least 30 pairs in every block of one run. No individual run meets both arm fill minimums. Guarded fills remain zero. The [earlier audit](ANALYZE-BLOCKERS.md) explains the funding gaps. Do not pool runs to pass a gate.

## Assumptions and calculation

- Each asset, interval, direction and 2R target shares a random-walk Beta prior with mean 1/(1+R) and strength four. This is fixed partial pooling toward a common baseline. No learned cross-asset hyperparameters. With h hits among n resolved observations the posterior mean is (h + 4/(1+R))/(n+4). Prior share is 4/(n+4). The 95% interval uses 100,000 seeded beta draws. The interval reflects binomial uncertainty conditional on the sampled barriers.
- Three consecutive development blocks end at the cutoff. Width is the greater of 120 days and 36 decision spacings rounded up to complete days. Spacing is 49 bars. A decision uses only past data, enters at the strictly subsequent open and inspects 48 bars. Ambiguous, unresolved and cross-block outcomes are excluded. Default historical geometry sizes at the subsequent open. The displayed plan uses the last verified close. A manual fill retains displayed levels. The estimates describe comparable barriers, not exact conditional fills for a user-edited configuration.
- Reference range is EWMA true range with a 14-observation seed, alpha 2/15 and ordinary ATR fallback. The stop seeks at least one range and enough distance for round-trip costs, rounded outward. Default limits are 0.75–3 ranges or the protective 20-bar extreme at least 0.75 away. Targets are 2R, 3R and 4R. TP1 must reach 1.5R. Only the strict forecast path uses the 48-bar forecast distance.
- One side costs 10 bp fee plus 2 bp slippage. Stop cost share is 0.0012 × (entry + stop) / distance, capped at 15% by default. For estimates c is that share less the signed mean funding contribution where known. Breakeven is (1+c)/(1+R). Net R is p(1+R) − 1 − c, with the same transform applied to interval endpoints. This uses stop-based friction as a fixed approximation. Actual settlements price both legs. The interval omits funding variance, gap size, unresolved paths and multiple-selection effects. Rank by posterior mean less breakeven, then the nearest available higher interval's last closed direction, then deterministic ID.
- Liquidity defaults are at most 10 bp spread and at least 1,000 USDT on each side at the best quote. A book snapshot cannot guarantee execution. Listing freshness is 90 seconds, quote and observation freshness 60 seconds. Closed candles must still be current. The live metals calendar applies [Dukascopy reference hours](https://www.dukascopy.com/swiss/english/forex/forex-trading-accounts/link/) separately from Binance listing status.

## Forward journal and verification

A click within the receipt lifetime saves the selected tier, geometry, policy, input hash and schedule in the isolated manual stream. Opening gaps that invalidate direction, cost or minimum reward cancel the fill. Only resolved nonambiguous results with net R enter the tier mean. Repeated analyses are counted separately from manual outcomes. The existing Phase 22 settlement and attribution path and registered forward studies remain distinct. No UI setting, favorable posterior or paper result can approve a tier. Any future promotion requires existing pre-registration, evidence, trust and owner approval checks. This release rejects even a forged positive snapshot.

The local journal at 2026-12-13 20:54:33 UTC contained 138 analyses including intermediate browser checks, 27 discretionary and 111 abstentions, with zero tier-labelled manual entries or settlements. Fingerprint e2d77b5d4549b225ba1c6f1016f088da068f53f3c6da3a9ff80798d393229537. Preliminary checks included a superseded session calendar and silver data. Use the final 44-row receipt for this audit. The Phase 25 scheduled task reported exit code zero at 02:23 IST. This verifies its last process status only.

Production build and type check passed. Targeted tests passed at f878e86 with 52 web cases and 35 Python cases. They covered all 44 policy fixtures, existing strict ladder behavior, both sides, funding, prior convergence, tick geometry, invalid and stale data, quarantine propagation, expired sessions, forged promotion and isolated paper settlements. Ruff passed on the touched Python files. Edge ran scripts/e2e/analyze-matrix.mjs --perps and scripts/e2e/phase25-evidence.mjs at 1440, 768 and 390 CSS pixels for the responsive checks. No real order or live manual click was made. Tests used temporary databases for outcomes. The full monorepo suite and unrelated spot/AI paths were outside this targeted run.

## Remaining project issues and dependencies

| Area | Open issue and next requirement |
|---|---|
| Evidence | Disabled models, inadequate comparable fills, thin blocks and no approved calibrated policy. Continue existing prospective collection. The registry is closed. |
| Coverage | No pre-listing metal contracts. Higher intervals need years for independent windows. Preserve native gaps, silver conflicts, receipt checks and pinned digests. |
| Funding and open interest | Missing funding and incomplete open-interest sessions remain. Recover only authenticated same-contract history. Never impute unavailable costs or backdate observations. |
| Calendar | Verified normal openings extend through December 23 UTC. Update holiday and exception coverage before then. Unknown sessions block plans. Unexpected venue outages can precede status updates. |
| Geometry and estimates | Historical counts are a fixed default 2R benchmark. Validate other targets, nondefault geometry, slippage and funding sensitivity separately before relying on them. Sparse gold cells need more data. |
| Execution | The selected reference can drift before the next open. Spread and depth can disappear. A paper result cannot establish executable capacity. No automatic trading. |
| Reliability | Freshness failures, missing candle frames and upstream outages can prevent analysis. Without a usable frame no overlays or saved receipt are available. Short histories can lack context. |
| Operations | The Windows collector needs a logged-in, awake machine, network and local storage. Missed prospective decisions cannot be backfilled. Monitor scheduled runs, receipt conflicts and journal capacity. |
| Scope | Desktop browser viewport emulation does not verify physical touch devices. No long-duration uptime test, independent replication, full security review or complete project-wide defect census was performed. |

## Receipts

- [Live matrix](phase27-audit.json) SHA-256 c5319f33e7d5d70bb6209ed7d8ac81d8f0fa2f353d478c8cf66f11dc34c82ce2. Source timestamps and individual hashes are in each row.
- [Original matrix](analyze-audit.json) SHA-256 bed9e38792f1bcdb5d04421bf5282c960b6be5bf94726aaf1eb420bd058c02ef. [Phase 25 inputs](phase25.json) SHA-256 962f8f0027ed3449a8cc75beec6e37f288bd8cb2edf62f36c19348fd41256079.
- [Development cells](../apps/api/src/insightaxis_api/ledger/plan_cells.json) pinned digest 5cb93af0a2a7ad1765efa70379481797c80298592d2290e3546415a540f5861a. Per-side samples, raw parent hashes, dates, funding coverage and generator provenance are embedded. Registered support digest b6a7d113638f0276793ed06dca009b2285a2fea7e31bb62d39981e88128c0cdb.
- [Previous pushes and secret scan](PHASE27-PUSH-AUDIT.md). Phase 27 stayed local.

## All 44 live selections and historical counts

B means discretionary. C means No trade. All strict tiers remained unqualified. Reasons can overlap. All dates and periods are UTC. [Live receipt](phase27-audit.json) includes per-selection observation time, bar count, candle period, source, market snapshot, engine and input fingerprints.

Each registered entry is pairs (block 1/2/3), in [pinned support](../apps/api/src/insightaxis_api/ledger/replay_support.json) order. The same numbers apply before and after. Each descriptive entry is resolved n (block 1/2/3), previously unavailable in Analyze for every row. Spent counts are subsets of those totals. Different exposures, block widths and windows prevent treating descriptive counts as additional paired observations.

| Contract / interval | Tier and codes | Registered before = after | Long n | Short n | Spent L/S |
|---|---|---|---|---|---|
| BTCUSDT/1m | C TIMEFRAME, COST | 1115 (0/0/1115) | 7 (0/0/7) | 8 (0/0/8) | 0/0 |
| BTCUSDT/3m | C TIMEFRAME, STALE, COST | 371 (0/0/371) | 15 (0/0/15) | 15 (0/0/15) | 0/0 |
| BTCUSDT/5m | C COST_DOMINATED, COST | 220 (0/0/220)<br>1708 (704/522/482) | 31 (11/2/18) | 35 (13/4/18) | 15/17 |
| BTCUSDT/15m | C COST_DOMINATED, COST | 59 (0/0/59)<br>540 (234/173/133) | 48 (20/8/20) | 52 (22/5/25) | 32/32 |
| BTCUSDT/30m | C TIMEFRAME, COST | 20 (0/0/20) | 89 (40/18/31) | 74 (31/16/27) | 68/53 |
| BTCUSDT/1h | B short | 0 (0/0/0)<br>109 (58/42/9) | 97 (36/24/37) | 88 (38/23/27) | 79/73 |
| BTCUSDT/2h | C TIMEFRAME | 0 (0/0/0) | 91 (33/33/25) | 88 (32/33/23) | 82/81 |
| BTCUSDT/4h | B short | 0 (0/0/0)<br>33 (20/0/13) | 105 (35/35/35) | 105 (35/35/35) | 73/73 |
| BTCUSDT/6h | C TIMEFRAME | 0 (0/0/0) | 105 (35/35/35) | 104 (35/35/34) | 49/48 |
| BTCUSDT/12h | C TIMEFRAME | 0 (0/0/0) | 104 (35/34/35) | 102 (33/34/35) | 25/25 |
| BTCUSDT/1d | B short | 0 (0/0/0)<br>0 (0/0/0)<br>0 (0/0/0) | 52 (0/17/35) | 51 (0/16/35) | 12/12 |
| ETHUSDT/1m | C TIMEFRAME, COST | 1115 (0/0/1115) | 2 (0/0/2) | 5 (0/0/5) | 0/0 |
| ETHUSDT/3m | C TIMEFRAME, COST | 371 (0/0/371) | 15 (0/0/15) | 12 (0/0/12) | 0/0 |
| ETHUSDT/5m | C COST_DOMINATED, COST | 220 (0/0/220)<br>1708 (704/522/482) | 70 (34/12/24) | 65 (36/8/21) | 51/48 |
| ETHUSDT/15m | C COST_DOMINATED, COST | 59 (0/0/59)<br>540 (234/173/133) | 129 (62/27/40) | 131 (65/19/47) | 98/98 |
| ETHUSDT/30m | C TIMEFRAME, COST | 20 (0/0/20) | 154 (67/35/52) | 153 (71/37/45) | 127/132 |
| ETHUSDT/1h | B short | 0 (0/0/0)<br>109 (58/42/9) | 119 (47/32/40) | 129 (48/40/41) | 102/113 |
| ETHUSDT/2h | C TIMEFRAME | 0 (0/0/0) | 97 (33/35/29) | 100 (34/34/32) | 89/92 |
| ETHUSDT/4h | B short | 0 (0/0/0)<br>35 (19/0/16) | 104 (35/35/34) | 104 (35/35/34) | 72/72 |
| ETHUSDT/6h | C TIMEFRAME | 0 (0/0/0) | 105 (35/35/35) | 105 (35/35/35) | 49/49 |
| ETHUSDT/12h | C TIMEFRAME | 0 (0/0/0) | 102 (32/35/35) | 102 (32/35/35) | 25/25 |
| ETHUSDT/1d | B long | 0 (0/0/0)<br>0 (0/0/0)<br>0 (0/0/0) | 51 (0/16/35) | 51 (0/16/35) | 13/13 |
| XAGUSDT/1m | C COST_DOMINATED, CLOSED, COST | 938 (0/0/938) | 1 (0/0/1) | 1 (0/0/1) | 0/0 |
| XAGUSDT/3m | C COST_DOMINATED, CLOSED, COST | 213 (0/0/213) | 4 (0/0/4) | 1 (0/0/1) | 0/0 |
| XAGUSDT/5m | C COST_DOMINATED, CLOSED, COST | 220 (0/0/220) | 75 (68/4/3) | 77 (66/6/5) | 72/72 |
| XAGUSDT/15m | C COST_DOMINATED, CLOSED, COST | 59 (0/0/59) | 118 (77/24/17) | 110 (72/21/17) | 106/95 |
| XAGUSDT/30m | C COST_DOMINATED, CLOSED, COST, RISK | 11 (0/0/11) | 119 (57/42/20) | 108 (59/29/20) | 107/94 |
| XAGUSDT/1h | C COST_DOMINATED, CLOSED, COST, RISK | 0 (0/0/0)<br>0 (0/0/0) | 92 (31/36/25) | 95 (36/32/27) | 79/83 |
| XAGUSDT/2h | C TIMEFRAME, CLOSED, COST, RISK | 0 (0/0/0) | 68 (8/30/30) | 62 (8/28/26) | 60/54 |
| XAGUSDT/4h | C CLOSED | 0 (0/0/0)<br>0 (0/0/0) | 38 (0/4/34) | 36 (0/4/32) | 35/33 |
| XAGUSDT/6h | C TIMEFRAME, CLOSED | 0 (0/0/0) | 24 (0/0/24) | 26 (0/0/26) | 22/24 |
| XAGUSDT/12h | C TIMEFRAME, CLOSED | 0 (0/0/0) | 11 (0/0/11) | 11 (0/0/11) | 11/11 |
| XAGUSDT/1d | C CLOSED | 0 (0/0/0)<br>0 (0/0/0) | 5 (0/0/5) | 5 (0/0/5) | 5/5 |
| XAUUSDT/1m | C COST_DOMINATED, CLOSED, COST | 1115 (0/0/1115) | 0 (0/0/0) | 0 (0/0/0) | 0/0 |
| XAUUSDT/3m | C COST_DOMINATED, CLOSED, COST | 371 (0/0/371) | 0 (0/0/0) | 0 (0/0/0) | 0/0 |
| XAUUSDT/5m | C COST_DOMINATED, CLOSED, COST | 220 (0/0/220) | 8 (8/0/0) | 8 (7/0/1) | 8/7 |
| XAUUSDT/15m | C COST_DOMINATED, CLOSED, COST, RISK | 59 (0/0/59) | 10 (10/0/0) | 12 (11/1/0) | 10/12 |
| XAUUSDT/30m | C COST_DOMINATED, CLOSED, COST | 20 (0/0/20) | 18 (14/2/2) | 19 (13/5/1) | 16/18 |
| XAUUSDT/1h | C COST_DOMINATED, CLOSED, COST | 0 (0/0/0)<br>0 (0/0/0) | 21 (14/4/3) | 18 (14/2/2) | 19/18 |
| XAUUSDT/2h | C TIMEFRAME, CLOSED, COST | 0 (0/0/0) | 30 (5/14/11) | 28 (5/12/11) | 23/22 |
| XAUUSDT/4h | C CLOSED | 0 (0/0/0)<br>0 (0/0/0) | 29 (0/3/26) | 25 (0/3/22) | 25/21 |
| XAUUSDT/6h | C TIMEFRAME, CLOSED | 0 (0/0/0) | 26 (0/0/26) | 23 (0/0/23) | 24/21 |
| XAUUSDT/12h | C TIMEFRAME, CLOSED | 0 (0/0/0) | 13 (0/0/13) | 13 (0/0/13) | 12/12 |
| XAUUSDT/1d | C CLOSED | 0 (0/0/0)<br>0 (0/0/0) | 6 (0/0/6) | 6 (0/0/6) | 6/6 |
