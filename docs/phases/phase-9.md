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
