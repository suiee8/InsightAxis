# Phase 9: closing the brief's gaps

Order agreed on 2026-11-22: 9.1, 9.4 (stop for review), then 9.2, 9.3, 9.5.

Standing rules for this phase:

- **No probabilities.** Confidence (0 to 100) and scenario weights are a relative weight of the evidence and are labelled "uncalibrated" until the ledger or a replay has enough samples. Frequency-based percentages are shown only with their sample size. The validator still rejects "probability" (and "odds", "chance") for wave scores and everywhere else.
- **Replay** (9.4) uses the engine-only verdict only, never a model-written one, and its results are labelled "replayed".
- **Replay and backtest honesty:** engine parameters are fixed before results are looked at, the most recent 30% of data is held out of sample, in-sample and out-of-sample are reported separately, fees and slippage are included, sample sizes are shown, and breakdowns with too few trades say "insufficient data".
- No provider keys are asked for or stored. Live push and Telegram tests are skipped.
- Scanner and licensed real-time stock data are out of scope.

## 9.1 Full verdict, chart overlay, log and percent scale

### What changed

| Part | What it does | Where |
| --- | --- | --- |
| Six-level bias | Strong Long, Long, Neutral, Short, Strong Short, No Trade. "Strong" needs high confidence **and** the ledger's calibration gate open; the gate is read when the verdict is made and stored on it. With the gate closed (always, on a new machine) nothing is labelled Strong | `extras.ts` `biasLabelOf`, `server/analysis.ts` |
| Confidence 0 to 100 | Share of the signal weight on the verdict's side times signal coverage (full range from 8 signals). Capped at 64, below "high", when the Elliott Wave structure may be unmodelled or the strongest higher timeframe disagrees. For neutral and no-trade verdicts it is shown as "evidence lean N/100" with the reason it is not a trade. Labelled "relative weight of the evidence, uncalibrated" | `extras.ts` `confidenceOf` |
| Top 3 factors | The three heaviest signals on the verdict's side, each with its first number | `extras.ts` |
| Per-timeframe table | `mtf_confluence` tool: the same compact lean (HMA 21 slope, Supertrend, RSI, MACD histogram, ADX/DI, market structure) on 1D, 4H, 1H and 15m. Timeframes above the chart timeframe add evidence (1D 1.0, 4H 0.75, 1H 0.5); the chart timeframe and lower ones are shown only. A timeframe with under 60 closed bars or that the venue does not have is an "n/a" row with the reason. It replaces the single higher-timeframe tool | `mtf.ts` |
| Scenarios | Primary and alternate, with each side's share of the signal weight (sums to 100), stored as packet facts `scenario.long.weight` and `scenario.short.weight`, plus what each expects and what ends it | `extras.ts` `scenariosOf`, `packet.ts` |
| Plan | Entry zone (from the last price back towards the stop by a quarter ATR, at most a third of the risk), entry, stop, **TP1 to TP3** (structural levels first, then 2, 3.5 and 5 ATR). Reward to risk is quoted from the entry, the worse end of the zone | `plans.ts` |
| Position size | Account size and risk % typed on the card; units, notional, amount lost at the stop and the leverage it implies. Computed in the browser, stored in `localStorage` only, never sent to the API or a model | `risk.ts`, `VerdictPanel.tsx` |
| Elliott Wave counts | Primary and alternate count per degree, each with its relative score and invalidation | `tools.ts` (`ew.<degree>.alt.*` facts), `extras.ts` |
| What would change my mind | Built by code from facts (close beyond the stop, beyond the EW invalidation, a break of the latest swing, the highest timeframe turning). A model may write its own list; it goes through the same validator (bare numbers and probability words rejected) | `extras.ts`, `validator.ts` |
| Chart overlay | Overlay spec on every verdict: entry zone, stop, TP1 to TP3, EW invalidation, key levels, the zone price is in, the primary wave path per degree and chart-pattern levels. Every price is a packet fact the item names (wave points are now facts too). One switch for the layer, one per group, one per item. Drawn only on the market and timeframe the verdict was made for | `extras.ts` `overlayOf`, `verdict-overlay.ts`, `verdict-overlay-store.ts` |
| Log and percent scale | Lin, Log and % buttons in the chart toolbar; the choice is saved with the other chart preferences | `chart-engine/types.ts`, `lightweight.ts` |

### Verified in this commit (measured)

| Check | Result |
| --- | --- |
| Agent suite (17 new tests: per-timeframe table, confidence and caps, scenario weights, three targets and entry zone, change-my-mind validation, EW alternates, every overlay price is a named fact, Strong gate, position size, no probability words and every number in every new text field traceable to a fact) | 78 pass |
| Web unit (2 new: four timeframes requested and a missing one becomes an n/a row; the Strong gate is copied, an unreadable ledger counts as closed) | 105 pass (103 in the full run, then the 2 new ones in the `src/server` run after they were added) |
| Web typecheck and lint | clean |
| Browser 9.1 against Docker | 31/31: scale modes (log spacing checked numerically, choice survives reload); six-level bias with no Strong; confidence text; four timeframe rows all measured on Binance; scenario weights sum to 100 and equal the facts; overlay drawn (8.5% of chart pixels differ on vs off), layer, group and item switches, cleared on market change; plan with entry zone and TP1 to TP3 (found on BTC/USDT 15m); position size equals 1% of 10,000 over the stop distance; account size never posted |
| Browser Phase 3, 4, 5, 6, 7, smoke | 32/32, 14/14, 21/21, 54/54, 40/40, 25/25 |
| Browser Phase 8 | 47/47 after fixes (first run 42/47, see below) |

Found and fixed on the way: the scale buttons' accessible names did not contain their visible text ("Lin" vs "Linear price scale"); the overlay group checkbox sat inside a `<summary>` (nested interactive controls); Collection and AI models shifted their layout while loading (CLS 0.22 and 0.11; now 0.007).

### Not verified, limits

- The confidence formula, its caps and the scenario weights are my rule choices. They are not calibrated; the ledger and the replay in 9.4 are what can test them.
- The per-timeframe lean is a compact rule set, not the full analysis run four times.
- The entry zone width (a quarter ATR, at most a third of the risk) and the ATR fill-ins for TP2 and TP3 are fixed constants, not optimised.
- Model-written verdicts were not exercised with a real provider (no keys, by your instruction). The mock-provider suite (Phase 6) still passes with the new schema.
- The API was not changed in 9.1 and its suite was not rerun.

## 9.4 Setup evidence: replay, breakdowns, calibration curve, stats on the verdict
### What changed
| Part | What it does | Where |
| --- | --- | --- |
| Setup labels | Every verdict carries a setup (chart pattern breakout, structure reversal (CHoCH), liquidity sweep, trend continuation, mixed signals; "none" when it is not long or short, in that precedence), the chart pattern and the intermediate wave type. Stored in new ledger columns (added to old ledger files on start) | `extras.ts` `setupOf`, `patternOf`, `waveTypeOf`; `ledger/store.py` |
| Replay of the analyst | Backtest > Replay the analyst. Runs the **engine-only** verdict (never a model) on every bar from the 120th, using only the bars up to that bar: the same 1,000-bar window as a live verdict and higher timeframes rebuilt from the chart bars (complete buckets only). Each plan is resolved by the ledger's own `resolve_plan` (target 1, stop, EW invalidation or 48 bars; stop assumed when one bar touches both). One trade at a time: a plan made while a trade is open is counted as skipped. Fees and slippage are charged on both legs and taken off R. Runs are stored (20 per market) with the engine fingerprint and labelled "replayed" | `agent/src/replay.ts`, `ledger/replay.py`, `ledger/replay_routes.py`, `server/replay.ts`, `ReplayPanel.tsx` |
| Fixed settings | The engine fingerprint is the SHA-256 (first 16 hex) of every constant the decisions use: indicator specs, the lean threshold, plan constants, window and timeframe settings, agent version. Nothing is fitted to replay results | `ENGINE_PARAMS` in `replay.ts` |
| Out of sample | The newest 30% of the decision span (by time) is out of sample. In sample and out of sample are reported in separate sections and never pooled. A plan still open at the end is left out and said so | `ledger/replay.py` |
| Breakdowns | Overall and by setup, chart pattern, wave type, side and confidence band (0-20 ... 80-100). Under 30 trades a group says "insufficient data (n=..., needs 30)" and shows no rate. Rates come with n and a 95% range | `ledger/replay.py`, `ReplayPanel.tsx` |
| Ledger breakdown | Collection > Verdict ledger: live verdicts grouped by asset, timeframe, setup, chart pattern, wave type, provider and model, band or side, with the same 30-sample rule. Live and replayed results are kept apart | `GET /api/v1/ledger/breakdown`, `LedgerView.tsx` |
| Calibration curve | Win rate per confidence band from the live ledger, with the note that it tests whether higher scores win more often, not that a score of 70 wins 70% of the time | `ledger/stats.py` `curve`, `LedgerView.tsx` |
| Stats on the verdict | The verdict card's "Replayed history": this market out of sample, this setup, this confidence band, and in sample for comparison, each with n or "insufficient data". Says so when the stored run came from a different engine fingerprint | `server/analysis.ts`, `GET /api/v1/replay/stats`, `VerdictPanel.tsx` |
| Access | Only the web server, with the API token, can store a run (`POST /api/v1/replay/runs`); the browser proxy allows the GET routes only. One replay runs at a time | `server/guard.ts`, `app/api/replay/route.ts` |

### One real replay (measured in this commit)
Binance BTC/USDT 1h, 2,000 bars, 1,881 decisions from 2026-09-05 11:00 to 2026-11-22 19:00 UTC, split at 2026-10-30 07:00. Costs 10 bp fee and 2 bp slippage per side. Engine `640b7e2a866769f9`. One plan open at the end, left out.

| | In sample (oldest 70%) | Out of sample (newest 30%) |
| --- | --- | --- |
| Decisions | 1,316: 254 long, 252 short, 283 neutral, 527 no trade; 405 plans skipped (trade open) | 565 |
| Trades | 101: 34 target, 64 stop, 3 expired (1 ambiguous) | 48: 23 target, 24 stop, 1 expired |
| Won | 34% of n=101 (95% range 25% to 43%) | 48% of n=48 (34% to 62%) |
| Mean R after costs | -0.57 | -0.12 |
| Costs per trade | 0.48R | 0.33R |
| Groups with 30+ trades | chart pattern breakout n=43 (37%, -0.51R); trend continuation n=31 (32%, -0.62R); long n=48 (29%); short n=53 (38%); band 60-80 n=53 (32%) | short n=40 (50%, -0.04R); everything else insufficient data |

Read this as one market over 11 weeks. Both segments lose after costs. Costs are a third to a half of the risk per trade because 1h stops are close to the entry.

### Verified in this commit (measured)
| Check | Result |
| --- | --- |
| Agent suite (7 new: resampling builds complete buckets with correct OHLCV and taker split; prefix-consistent; deterministic; no lookahead (changing later bars leaves earlier decisions unchanged); each decision equals a live engine-only verdict on the same bars; no model called; fingerprint recorded) | 85 pass |
| API suite (16 new: target on the expected bar, no overlap, costs on both legs in R, short stopped, 30% split, open-at-end left out and blocking, neutral counted not traded, bands, separate segments with "insufficient data", a run resolved on store bars and labelled replayed, stats, validation/token/origin, live breakdown and curve endpoints, the sample rule, old ledger files migrated) | 307 pass, 5 skipped (network); `ruff check` and `ruff format --check` clean |
| Web unit (6 new: request validation, proxy allow-list (no browser POST of runs), decisions from bar 120 with the fingerprint and no model call, the store request retried once after a dropped connection and never after an HTTP error, too little history refused, stats attached with the engine match) | 111 pass; typecheck and lint clean |
| Browser 9.4 against Docker | 32/32: replay from the Backtest page; labelled Replayed; decisions on every bar from the 120th (1,881 of 2,000); the split at 70% of the span; trade counts match outcomes; every group under 30 says insufficient data with no rate; costs positive; separate sections with n, fees, slippage and fingerprint on the page; the browser's POST of a run refused (404); stats endpoint; curve with five bands and its note; ledger breakdown by every grouping loads; the verdict card's replayed block (out of sample, in sample apart); no request to a model provider; no page errors |
| Replay speed | 2,000 bars of BTC/USDT 1h: 36.0 s of decisions (19.1 ms each), 39.7 s wall, in the Docker web container. A first run measured 40.5 s (21.5 ms). The UI says about 20 ms per bar and 45 seconds for 2,000 |
| Browser Phase 3, 4, 5, 6, 7, 8, 9.1, smoke | 32/32, 14/14, 21/21, 54/54, 40/40, 47/47, 31/31, 25/25 |

Found and fixed on the way: the store request failed with "other side closed". The replay blocks the web server's event loop for tens of seconds, the API closes its idle keep-alive connection after 5 s, and fetch then reuses the dead socket. It now retries once on that network error. Phase 7 and 8 scripts picked the wrong "Timeframe" select once the replay panel was added; they now take the backtest form's. A Phase 5 check expected at least 4 Elliott Wave rule rows; the current BTC count is a developing A-B with 2 rules, so it now checks that the row count equals the shown count's rule count.

### Not verified, limits
- **Higher timeframes in replay come only from the fetched chart bars.** A timeframe needs 60 complete buckets, so on a 2,000-bar 1h replay 4H counts from about bar 240 and 1D only from about bar 1,440. Most in-sample decisions therefore have no 1D evidence while out-of-sample ones do, and the two segments are not made under the same conditions. Fetching each higher timeframe's own history would remove this; it is not done.
- Order book, funding, open interest and macro inputs have no history, so replayed verdicts are made without them. Live verdicts can use them.
- One market, one timeframe, one run. Nothing here says the engine has an edge; the numbers above say it lost after costs on this sample.
- The 30-trade minimum and the 95% range (Wilson for win rate) are the ledger's existing rules, applied unchanged.
- The calibration curve and the live breakdowns were checked for shape and the sample rule with an empty and a test ledger, not on a real live history (there is none yet).
- Confidence and scenario weights stay labelled "relative weight, uncalibrated". One replay with 48 out-of-sample trades and no band above 30 is not enough to calibrate them.