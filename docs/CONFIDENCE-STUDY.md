# Confidence and trading costs across four markets

**Decision on 17 December 2026.** Keep the existing trading policy. The learned filter had too few fills and lost money. The simpler cost and stop-distance screen improved 42 of 48 simulated returns and tied six. Four of its returns were positive. Two were based on just two gold trades in the same period. The other two came from the earlier BTC study and did not repeat in the recent window. The 48 comparisons share observations and are not independent trials.

The [full results](confidence-results.csv) contain 192 rows covering all four policies. Each return compounds one strategy on one instrument and timeframe. Avoid adding them as a portfolio. A zero with no trades means the strategy stayed in cash. The [execution cost analysis](cost-attribution.csv) reprices the 48 original-engine runs from zero to 24 basis points per side. The [expanded study](EXPANDED-RESULTS.md) explains the losses and tests alternative strategies on longer histories.

## Recent results after modeled costs

Test dates are 25 November through 16 December 2026 UTC. Each pair below shows the original engine followed by the cost and stop-distance screen. The learned model took no trades in either horizon except for the four silver trades discussed below.

| Instrument | Bars | 12-bar maximum | 48-bar maximum |
| --- | --- | ---: | ---: |
| Gold perp | 5m | −38.27% → +0.09% | −34.82% → +0.35% |
| Gold perp | 15m | −23.30% → −3.39% | −19.14% → −2.90% |
| Gold perp | 1h | −4.80% → −2.67% | −3.57% → −1.96% |
| Gold perp | 4h | −0.83% → −0.69% | −1.11% → −0.99% |
| Silver perp | 5m | −33.65% → −5.94% | −29.28% → −4.99% |
| Silver perp | 15m | −15.22% → −5.17% | −11.85% → −4.70% |
| Silver perp | 1h | −2.03% → −1.25% | −0.54% → −0.43% |
| Silver perp | 4h | −1.02% → −1.02% | −0.50% → −0.50% |
| BTC spot | 5m | −18.03% → −4.04% | −17.54% → −5.01% |
| BTC spot | 15m | −6.15% → −4.55% | −5.84% → −4.24% |
| BTC spot | 1h | −1.02% → −1.02% | −0.96% → −0.96% |
| BTC spot | 4h | −0.79% → −0.54% | −0.50% → −0.25% |
| ETH spot | 5m | −12.07% → −2.06% | −10.47% → −1.67% |
| ETH spot | 15m | −3.59% → −1.60% | −3.76% → −2.19% |
| ETH spot | 1h | −2.64% → −2.45% | −2.41% → −2.14% |
| ETH spot | 4h | −1.28% → −1.28% | −0.75% → −0.75% |

Gold on five-minute bars with a 48-bar maximum made 1.52% before costs across 263 original trades, then lost 34.82% after costs. Of those trades, 76 went from nonnegative gross returns to losses. The simpler screen led to just two trades. Their 0.35% net gain cannot establish a repeatable advantage.

On one-hour silver with a 48-bar maximum, the original 35 fills lost 0.54%. The learned filter took four trades, hit three first targets and ended with two net winners. Gross return was +0.012%, net return was −0.083% and doubled-cost return was −0.180%. The additional repeated-loss veto changed no fills. These samples cannot establish whether that veto helps.

## How well did confidence match the results?

The learned model predicted a first-target hit for 40.3% of the original 15m gold fills on average. Only 29.0% hit that target across 124 scored trades with a 48-bar maximum. For silver on the same settings, the estimate was 40.0% and the observed rate was 38.3% across 128 trades. The gold discrepancy is another reason to keep these estimates out of live recommendations.

The last four CSV columns score the same learned model on the trades each policy took. For the engine rows this measures how the new model assessed the original plans before filtering. Unavailable scores, ambiguous fills and uncertain funding are excluded from this diagnostic. The Brier score averages the squared difference between a probability and the observed target outcome, with lower values indicating smaller errors. Empty cells mean there were no eligible observations. Policy rows can have very different trade counts. A target hit can still lose money after costs.

## Archived crypto check

A separate model trained on BTC and ETH spot observations starting 1 January 2024. It was evaluated from 1 November 2024 through 28 February 2025. The decision cadence differs between windows, so interpret each separately. BTC 4h rose from +1.30% to +1.80% after filtering with a 48-bar maximum, and from +1.45% to +1.80% with 12 bars. Both recent BTC 4h tests remained negative. The confidence model made just one historical trade, an ETH 4h loss of 0.25%.

## Protocol and limitations

* The [replay](../scripts/research/confidence_replay.ts) calls the current engine-only verdict with completed higher timeframes built from the input bars. Each decision uses 120 to 1,000 chart bars. This is a simulation of the deterministic plan engine, with no language model or live order execution. The earlier next-candle ridge forecast has no entry and exit policy and is not a trading benchmark.
* The [data importer](../scripts/research/confidence_data.py) rechecks registered Binance archive hashes and reconciles 1m candles with 15m closes. It checked all 76,176 recent bars against native Binance intervals. All fields matched within tolerance except 13 five-minute silver opens that differed by 0.01. The replay uses the native five-minute open and retains the discrepancy log. Six silver 15m open differences versus minute aggregation are documented in the [forecast study](METALS-TRANSFER.md). All dates from March 2025 through October 2026 remain excluded.
* The November–December input begins on 1 November 2026. The 16 December metals inputs came from separately cross-checked Binance REST responses. The study uses 276 historical funding events per metal. Uncertain exit-bar funding is charged when adverse and ignored when favorable. No broker quote supplies a Binance fill. The nine-year Dukascopy mirror contributes a direction prior by four-hour UTC block and prior 15m direction for metals only.
* Candidate decisions are sampled every third 5m bar and every 15m, 1h and 4h bar. The earlier crypto study samples every 36th, 12th, fourth and first bar respectively. Spot is long or cash. Perpetuals can go long or short. Each policy waits one full bar and enters at the next open only if inside the planned stop and target. The stop takes precedence on ambiguous bars, gaps through stops fill at the open, invalidation uses the close and unresolved trades expire at the last close. Only decisions with a complete horizon are eligible. Positions do not overlap within a policy and scope.
* Model fees are 10 basis points and slippage is 2 basis points per side. The stress test doubles both. Position sizing targets 0.25% equity risk to the stop including projected costs, capped at one times equity. A gap or funding can exceed the risk target. These assumptions are not account-specific. Drawdown uses closed trades.
* The simple screen requires a stop distance of 0.5 to 5 times the mean of the last 14 true ranges, target room at least equal to risk and projected round-trip costs at most one third of target room. It evaluates the decision price. The learned policy also requires estimated first-target probability of at least 55%, a positive calibration slope and positive predicted return under doubled costs. It can cap the target at twice the initial risk. It cannot reverse a proposal or invent a missing signal.
* The [offline study](../scripts/research/confidence_study.py) uses logistic regression, a later probability calibration window and ridge regression for stressed returns. Inputs include the engine score, volatility, directional efficiency, taker flow, volume, setup class, risk and cost. Models pool the two instruments and four timeframes within each asset class, separately by horizon. The recent study refits weekly with seven calibration days. The earlier study refits every 28 days with 28 calibration days. A one-day gap separates fully matured fit and calibration outcomes from the next period. Historical training labels can overlap. Only the simulated positions and loss-memory slots are non-overlapping within each scope.
* The additional veto tracks up to 60 fully elapsed, comparable original plan windows by direction, trend alignment and breakout status. It requires at least ten outcomes and a loss rate of 65% after adding five wins and five losses. No ambiguous or uncertain outcomes enter that memory. A high predicted probability is not a guarantee. These dates were previously examined. No model was promoted from these results.

## Reproduction

Run with the existing verified archives, Dukascopy cache, Node dependencies and API environment. The first command rebuilds the replay bundle and reuses decisions only for matching inputs and bundle hashes. It downloads missing public REST responses. The second checks trade timing, position overlap, cost accounting, file hashes and compounded returns, then exports the table to the local confidence directory.

```powershell
apps/api/.venv/Scripts/python.exe scripts/research/confidence_study.py
apps/api/.venv/Scripts/python.exe scripts/research/confidence_report.py
```

The local directory is `data/quant-research/confidence`. The separate [Phase 25 recorder](PHASE25.md) resumed collection after the audited JSON migration. Its registered records were preserved. Offline simulations cannot replace missed forward observations.
