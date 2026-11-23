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
## 9.4b Replay fix: higher timeframes from their own history, three more replays, negative-expectancy warning
### Rules added (from the 9.4 review)
- **No tuning against replay results.** Any change to the engine gets a new engine fingerprint and is evaluated on markets or periods not used so far, with in sample and out of sample reported apart. Markets and periods used so far: BTC/USDT 1h and 4h and ETH/USDT 1h, 5 Sep to 22 Nov 2026 (4h: 13 Jan to 22 Nov 2026). Nothing in the engine changed in 9.4b.
- All replays run are reported, including bad ones. The list and parameters were fixed before the first result: `scripts/replay-batch.mjs`. The full unedited output is in `docs/phases/replay-results-9.4b.txt`.

### What changed
| Part | What it does | Where |
| --- | --- | --- |
| Own higher-timeframe history | A replay fetches each higher timeframe's own bars (enough to cover the span plus 300 bars, the window a live verdict sees) instead of rebuilding them from the chart bars. A decision only uses buckets that ended at or before its close. A timeframe the venue lacks gives an unavailable row, as live. The old behaviour is kept as `mtf_source: "resampled"` for comparison only | `agent/src/replay.ts` (`higherTimeframes`, `higher`), `server/replay.ts` |
| Fingerprint names the source | `engineFingerprint("own")` is the default and differs from `engineFingerprint("resampled")`, because the source changes what the engine sees. Runs from before this change (`640b7e2a866769f9`) no longer match and the card says so | `replay.ts` |
| Warning on the verdict card | "negative expectancy after costs in replay" when an out-of-sample line (this market, this setup, this confidence band) has n of at least 30 and mean R after costs at or below zero. Lines under 30 trades give no warning either way, they say "insufficient data" | `lib/replay-warning.ts`, `VerdictPanel.tsx` |

### Old and new, same market and configuration
BTC/USDT 1h, 2,000 bars, 10 bp fee and 2 bp slippage per side. "Recorded" is the 9.4 run (window ending 19:00 UTC); "control" and "own history" were run back to back now on the same bars (ending 22:00 UTC). The control rebuilds higher timeframes from the chart bars as 9.4 did.

| | Recorded 9.4 run | Control (rebuilt) | New (own history) |
| --- | --- | --- | --- |
| Engine fingerprint | `640b7e2a866769f9` | `1eadd62c4a92f2d2` | `2f3c8c17f20db395` |
| In sample: trades | 101 | 101 | 100 |
| In sample: won | 34% of n=101 (25% to 43%) | 34% of n=101 (25% to 43%) | 34% of n=100 (25% to 44%) |
| In sample: mean R after costs | -0.57 | -0.57 | -0.56 |
| Out of sample: trades | 48 | 48 | 48 |
| Out of sample: won | 48% of n=48 (34% to 62%) | 48% of n=48 (34% to 62%) | 48% of n=48 (34% to 62%) |
| Out of sample: mean R after costs | -0.12 | -0.12 | -0.12 |

The fix changed 1h in-sample decisions (long/short counts 254/252 became 262/236, one fewer trade, a different 40-trade chart-pattern group) and left the out-of-sample result identical. That is expected: the split falls near bar 1,436 and 60 daily buckets need about 1,440 chart bars, so the out-of-sample period already had nearly full 4H and 1D evidence in the old run. The confound existed but did not move the headline numbers. Result: the engine still loses after costs in both segments.

### Three replays, same fixed configuration
All with own higher-timeframe history, engine `2f3c8c17f20db395`, 1,881 decisions each, one plan still open at the end excluded. Ranges are 95% (Wilson) for win rate; "lower bound" is the lower bound of the mean R.

| Run | Segment | Trades | Won | Mean R after costs (lower bound) | Cost per trade |
| --- | --- | --- | --- | --- | --- |
| BTC/USDT 1h | in sample | 100 | 34% (25% to 44%) | -0.56R (-0.81R) | 0.48R |
| | out of sample | 48 | 48% (34% to 62%) | -0.12R (-0.51R) | 0.33R |
| ETH/USDT 1h | in sample | 128 | 38% (30% to 47%) | -0.39R (-0.62R) | 0.37R |
| | out of sample | 49 | 43% (30% to 57%) | -0.18R (-0.58R) | 0.28R |
| BTC/USDT 4h (own 1D) | in sample | 159 | 38% (31% to 45%) | -0.21R (-0.43R) | 0.22R |
| | out of sample | 59 | 42% (31% to 55%) | -0.10R (-0.46R) | 0.26R |

Every overall result is negative after costs, in sample and out of sample. The out-of-sample means are small negatives (-0.10R to -0.18R) with lower bounds below -0.45R. With 48 to 59 trades the data cannot separate a small edge from none; it does not show an edge.

Groups with 30 or more trades in a segment (all of them; everything else says "insufficient data", see the full file):
- BTC 1h in sample: chart pattern breakout n=43 (-0.51R), trend continuation n=31 (-0.62R), flat n=36 (-0.44R), zigzag n=59 (-0.63R), long n=47 (-0.62R), short n=53 (-0.51R), band 40-60 n=36 (-0.65R), band 60-80 n=40 (-0.51R). Out of sample: symmetrical triangle n=35 (+0.02R, lower bound -0.44R), zigzag n=36 (-0.09R), short n=40 (-0.04R).
- ETH 1h in sample: chart pattern breakout n=68 (-0.66R), trend continuation n=32 (-0.06R), zigzag n=89 (-0.42R), long n=64 (-0.48R), short n=64 (-0.31R), band 20-40 n=30 (-0.51R), band 40-60 n=37 (-0.27R), band 60-80 n=61 (-0.41R). Out of sample: chart pattern breakout n=34 (+0.19R, lower bound -0.30R), zigzag n=30 (-0.33R), short n=38 (-0.03R).
- BTC 4h in sample: chart pattern breakout n=64 (-0.57R), structure reversal n=38 (+0.18R, lower bound -0.35R), trend continuation n=46 (0.00R), double bottom n=33 (-0.07R), double top n=34 (-0.38R), symmetrical triangle n=46 (-0.01R), flat n=57 (-0.17R), zigzag n=102 (-0.23R), long n=79 (-0.35R), short n=80 (-0.06R), band 40-60 n=52 (-0.37R), band 60-80 n=81 (-0.27R). Out of sample: flat n=34 (-0.12R), short n=34 (+0.09R, lower bound -0.37R).

What this does and does not say:
- "Chart pattern breakout" lost 0.51R to 0.66R per trade in sample on all three runs (n=40, 68, 64), but was +0.19R on ETH out of sample (n=34). A group that flips sign between segments is not evidence of an edge in either direction; none of these was selected or tuned.
- Confidence bands do not show the ordering a calibrated score would: on BTC 1h in sample band 60-80 (-0.51R) beat band 40-60 (-0.65R), on ETH 1h band 40-60 (-0.27R) beat band 60-80 (-0.41R). Confidence stays "relative weight, uncalibrated".
- All three out-of-sample overall results trigger the new card warning.

### Verified in this commit (measured)
| Check | Result |
| --- | --- |
| Agent suite (4 new: rows that add evidence per chart timeframe; an early decision equals a live engine-only verdict that has the full 1D/4H history; no lookahead in the higher timeframes (bars that end after a decision cannot change it); fingerprint names the source) | 89 pass |
| Web unit (3 new: warning rule at n 29/30 and mean R below, at and above zero; resampled mode fetches no higher timeframe and has its own fingerprint; higher timeframes fetched with the right sizes. Existing replay tests updated) | 114 pass; typecheck and lint clean |
| Browser 9.4 against Docker (3 new checks: own history used, 4H and 1D reach back 60 buckets before the first decision, the warning shows exactly when an out-of-sample line has n>=30 and mean R <= 0) | 35/35 |
| Browser 9.1 | 25/25. The six plan and position-size checks did **not run**: no market in the list had a plan at that moment, so they were not measured in this commit |
| Replay speed with the extra fetches | BTC 1h 37.2 s of decisions; ETH 1h 38.5 s; BTC 4h 32.2 s |

### Not verified, limits
- The warning's absent case (no warning when n is under 30 or mean R is positive) is covered by the unit test only; the browser run could only show the present case because the stored run has a negative out-of-sample mean.
- Browser suites other than 9.1 and 9.4 were not rerun in 9.4b although files under `apps/web/src` changed (the verdict card and replay panel). They are rerun at the end of 9.2.
- API suite not rerun: no change under `apps/api`.
- Own history covers the whole span only as far as the venue's history goes: 1D and 4H both reached back before the first decision on all three runs (checked from the fetched bars). A market with a short history would get fewer bars, and a timeframe below 60 buckets is shown as unavailable.
- The three replays are one quarter of 2026 in one market regime, on two assets. They do not show how the engine behaves in other regimes.
## 9.2 AI providers: limits and budgets first, then task models and chains, streaming chat, privacy, environment import
Order inside 9.2, as agreed: limits and budgets were built and tested first. Automatic re-analysis does not exist in InsightAxis, so there was nothing to switch off; nothing is spent unless you press a button. If it is ever added, it must go through the same limits (every model call does).

### What changed
| Part | What it does | Where |
| --- | --- | --- |
| Per-provider limits | Requests per minute (RPM), requests per day (RPD) and tokens per day, entered by you from the provider's own terms. A provider at a limit is skipped before anything is sent and the next one in the chain is tried; the skip is recorded in the verdict's attempts ("requests per minute limit (3) reached; next slot in about 51 s"). If every provider is at a limit the answer is `rate_limited` and nothing is sent | `ai/limits.py`, `ai/service.py` `_llm`, `complete`, `stream` |
| Global daily budgets | Requests per day and tokens per day across all providers, in UTC days. Shipped defaults 200 requests and 400,000 tokens (my choice, so a new install cannot spend without bound); you can change them or empty a box for no limit. When one is used up nothing is sent at all (`budget_exhausted`); the verdict falls back to the engine and says so | `ai/limits.py`, Settings > AI models |
| What counts | Every request sent, including ones that fail, each fallback attempt, each model call of Test connection (the model-list call is not a model call). The request is counted just before it is sent. Tokens are the provider's own `usage` when it sends one, otherwise 4 characters per token, and the page says how many of today's tokens were estimated. The token budget is checked against the estimated input size before sending, so it can be passed by at most one answer | `ai/service.py` |
| Usage panel | Today's requests and tokens against the budgets, and per provider: requests, failures, tokens, last-minute count and limits | `AiLimits.tsx`, `GET /api/v1/ai/usage` |
| Task models | A provider can use a different model for verdicts and for chat. Changing the verdict model clears the test result and turns tool calling off (the old test says nothing about the new model); tool calling only counts for the model it passed on | `ai/service.py` `_model_for`, `_tools_ok` |
| Task chains | Verdicts and chat can each have their own provider order, or leave a provider out. Without one a task uses the provider order | `ai/service.py` `_chain_rows`, `PUT /ai/chains/{task}`, `TaskChains` |
| Streaming chat | "Ask about this verdict" under the verdict. The model is given the verdict's facts and writes `[[fact ids]]`; the web server writes the facts' own text while the answer streams (a half-received id is held back). Fallback to the next provider only before any text has been sent; after that an error ends the answer. Stop closes the stream to the provider. When the answer is complete it is checked: a number the model typed (unless you typed it), a fact it was not given, probability wording. The answer is labelled, not withheld, because it has already been shown | `agent/src/chat.ts`, `server/chat.ts`, `AskPanel.tsx`, `POST /api/chat`, `POST /api/v1/ai/stream` |
| Test connection | Now also asks for a fixed JSON object (passes when the reply is the JSON, noting a code fence or surrounding text) and, on a separate button, a long-context question (a fact hidden in about 6,000 tokens). The long-context check is opt-in because it uses that many tokens of your quota. Neither changes whether the provider counts as "tested OK" (that is still the plain chat answer) | `ai/service.py` `test` |
| Privacy note | Settings > AI models says what is sent for a verdict, for chat and for a test, and what is never sent (account size and risk % stay in the browser) | `PrivacyNote` |
| Presets | Cerebras and Hugging Face Inference Providers, checked against their own documentation today (base URL, bearer auth, `GET /v1/models`, chat completions). **GitHub Models is not added**: GitHub's changelog says the service, including its inference API, was retired on 30 July 2026 ([github.blog](https://github.blog/changelog/2026-07-30-github-models-is-now-retired/)) | `ai/presets.py` |
| Environment import | If a provider's standard key variable is set where the API runs (listed in `.env.example`), you can add that provider without pasting the key. The page lists variable names only. Only the listed names are read, only by the API, and the key goes straight into the encrypted store. `docker-compose.yml` passes those names through from your shell when they are set; nothing sets any of them | `ai/presets.py` `ENV_KEYS`, `service.import_env` |
| Access | The browser can read usage and the environment list and change limits, orders and imports through the settings proxy; it cannot call `/ai/stream` or `/ai/complete`. Chat goes through `/api/chat`, which always grounds the question in a saved verdict. Foreign origins are refused | `server/guard.ts`, `ai/routes.py` |

### Verified in this commit (measured)
| Check | Result |
| --- | --- |
| API suite (47 new in `test_ai_limits.py`: limit arithmetic and sliding minute window, UTC-midnight reset, persisted budgets, RPM skip to the next provider, all-limited sends nothing, request budget stops everything and resets next day, a failed attempt still counts, provider token counts versus estimates, token budget checked before sending, Test connection counted and refused over budget, input validation and origin guard, task models and chains, tool calling tied to the tested model, JSON and context checks, streaming for OpenAI-style and Anthropic events cut mid-event, fallback only before text, broken stream not switched, limits applied to streams, env import never returns a key, old files migrated; 66 existing AI tests updated for the fourth check) | 354 pass, 5 skipped (network); `ruff check` and `ruff format --check` clean. Removing the per-provider limit check makes 3 of the new tests fail |
| Agent suite (14 new: chat prompt, fact placeholders identical however the stream is cut, no half-written id, unknown fact, typed numbers, probability words) | 103 pass |
| Web unit (11 new: SSE parser, chat request validation, fact text written in place of ids across cut bytes, flags reported after streaming, token only from the server, errors, what the proxy allows) | 125 pass; typecheck and lint clean |
| Browser 9.2 against Docker, mock provider (40 checks, 2 of them axe-core on the new settings sections and the open chat) | 40/40: Test connection ran 4 checks incl. JSON; the usage panel equalled what the provider saw (8 requests, 104 tokens = 13 per call, exact); Alpha at its limit was skipped and Beta wrote the verdict, Alpha not called; long-context check found the fact; the chat order changed without touching verdicts; the answer appeared in 4 pieces (first text at 66 ms, last chunk sent at 1,387 ms) with no half-written id; `[[price.last]]` became the verdict's own price text; chat used its own model on Beta only; a typed number was flagged; Stop closed the upstream stream; streamed calls shown as estimated; with the request budget used up an analysis fell back to the engine (`budget_exhausted`) and chat refused with the provider seeing nothing; empty budget means no limit; stream and complete routes not reachable from the browser; keys appear only in the request that saves their provider and nowhere in pages, responses, local storage or logs |
| Browser Phase 3, 4, 5, 6, 7, 8, smoke, 9.1, 9.4 | 32/32, 14/14, 21/21, 54/54, 40/40, 47/47, 25/25, 31/31 (the six plan checks ran: a plan existed), 35/35 |

Found and fixed on the way: axe `label-content-name-mismatch` on the "Leave out" button (its label did not contain its visible text) and `scrollable-region-focusable` on the chat log (not keyboard reachable); Phase 6 expected 14 presets (now 16); a first smoke run failed on the live Coinbase relay check (24/25) and passed on rerun (25/25), a live-network timing, not reproduced. Phase 7 ran before the last two small accessibility edits to the new settings and chat controls; those files are not on Phase 7's paths of concern and Phases 6, 8 and 9.1 ran after them.

### Not verified, limits
- **No real provider was called.** Streaming parsers for OpenAI-style and Anthropic events are tested against fakes written from the providers' documented formats. Whether a given real provider streams exactly that way, and returns `usage` or not, is for your own Test connection and chat to show. For streamed answers InsightAxis does not request usage (some providers reject the option), so those tokens are estimates.
- The Cerebras and Hugging Face presets are documentation checks only (as for every preset); only Test connection with your key shows they work.
- The per-minute window is in memory: a restart of the API forgets the last minute, so one burst is possible right after a restart. Daily counts survive restarts.
- Provider limits are what you type. InsightAxis does not know your plan's real limits.
- The daily budgets count attempts and estimated tokens. A budget is passed by at most the length of one answer; the provider's own billing is the authority.
- Test connection checks the model used for verdicts. A separate chat model is not tested on its own.
- The long-context check proves one fact can be found in about 6,000 tokens. It does not measure a provider's maximum context.
- Chat answers are checked after they are written. A wrong number cannot be pulled back from the screen, so the answer is labelled "Check this answer".
- Environment import was exercised in the browser only as its empty state (no provider key exists here, and none was set); the import path is covered by unit tests with an injected environment.
- The shipped budget defaults (200 requests, 400,000 tokens a day) are my choice, not measured against any provider.
## 9.3 Additional patterns and historical evidence

Triple tops and bottoms use three equal pivots and two nearby neckline pivots. Wedges, channels and ranges use two highs and two lows, boundary drift and width. Flags and pennants require a preceding impulse at least 2.5 times the initial width and confirm only in the impulse direction. Cups and handles use similar rims, two comparable legs, closes near the bottom on both sides of the pivot and a handle retracing at most one-third of the cup. All chart setups confirm on a close through a boundary. Added spinning tops, dragonfly and gravestone doji, and bullish and bearish outside bars.

Chart quality is a 0–100 description of pattern depth and the breakout close's distance from the boundary, each normalized by ATR. Candle strength is the confirming candle's body as a share of its range. The scores describe geometry. The version of the pattern ruleset is included in the replay fingerprint.

AAPL 1D historical data covers 2015-02-17 to 2017-02-16. The offline run used all 506 unadjusted OHLCV rows, the engine-only verdict, the existing non-overlapping ledger resolver, and 10 bp fee plus 2 bp slippage on each side. Engine `31d9c93011551bf2`. Decisions run from 2015-08-07 to 2017-02-17 UTC, split at the end of 2016-09-01 UTC. One trade stayed open and was excluded. The CSV SHA-256 is `24c7604edfd5afe862ddb9f9535e2fd7351f43711bfc442bca52055e15e37bcd`. [Historical CSV](https://raw.githubusercontent.com/plotly/datasets/master/finance-charts-apple.csv)

| Segment | Decisions | Resolved trades | Outcomes | Hit rate and expectancy after costs |
| --- | ---: | ---: | --- | --- |
| In sample | 271 | 34 | 13 target, 21 stop, one ambiguous counted as stop | 38.2% with a 95% interval of 23.9–55.0%, mean −0.376R |
| Out of sample | 116 | 12 | 5 target, 7 stop | Insufficient data |

Every chart-pattern group has insufficient data. In sample, the counts were ascending channel 3, descending channel 3, falling wedge 5, head and shoulders 3, inverse head and shoulders 4, rising wedge 12 and symmetrical triangle 4. Out of sample, they were ascending triangle 3, rising wedge 6 and symmetrical triangle 3. These are resolved engine-only trades grouped by the chart pattern attached to their decision. There is no demonstrated edge.

Patterns, agent and web unit suites passed. Chromium exercised the descriptive scores using synthetic candles. The historical run observed channels, wedges and a range breakout among the new chart patterns. The other new chart patterns were exercised with hand-built fixtures.

## 9.6 Large-history rendering

The baseline adapter handed the complete 100,000-candle window to Lightweight Charts at wide zoom. The Chromium CPU profile showed series validation, plot-row construction, time-point merging and garbage collection during that rebuild. The visible pan itself stayed near 60 Hz once the wide window had settled.

The renderer now groups consecutive candles in wide views. A group uses the first open, highest high, lowest low, last close and summed volume. Line and indicator plots use the final value in each group. The chart labels overview mode, and individual signal markers return at candle resolution. Drawings, time synchronization and the replay engine continue to use source timestamps. All candles remain in the history mirror.

Measured headless Chromium in the cloud dev environment with four CPUs available, a 1600×1000 viewport, Motion off, 100,000 deterministic one-minute candles, and 160 synthetic worker-delivered ticks per run. Tick-to-pixel was measured at the live edge after each pan/zoom sequence. Both runs used the same benchmark and an active CPU profiler during zoom. Timings are in milliseconds.

| Measurement | Baseline | Grouped overview |
| --- | ---: | ---: |
| Longest frame panning near the live edge | 16.8 | 16.8 |
| Longest frame during zoom-out | 1,700.0 | 100.0 |
| Zoom-out frame p95 | 16.7 | 16.8 |
| Longest frame panning at wide zoom | 16.8 | 16.8 |
| Tick-to-pixel p95 | 21.0 | 20.7 |
| Tick-to-pixel max | 96.6 | 32.7 |
| Price points sent to the renderer at wide zoom | 100,000 | 3,125 |

The zoom-out run was at the 100 ms limit to the reported precision. Around 60,800 actual candles were visible at the wide end of the gesture, with the full 100,000 held in the adapter. The real-feed benchmark and wide-view tick-to-pixel were outside this measurement. Use `IA_BROWSER_PATH=/usr/bin/chromium node scripts/e2e/large-history.mjs` against the no-Docker development stack to reproduce the synthetic run.
