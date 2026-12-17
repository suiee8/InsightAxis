# Four-market engine review · 17 December 2026

**No new trading policy qualified.** Of 98 comparisons, 15 earned a positive historical return after modeled costs, seven remained positive with doubled costs, and one passed the full historical screen. That one, a four-hour BTC breakout, made no trades in the recent Binance test. The existing recommendation policy remains in place. No experimental weights or trading rules were installed.

## What changed in the application

* The [Phase 25 recorder](PHASE25.md) recovered after 418 failed attempts. Compatibility checks preserved all 32 registrations and reproduced all 5,680 saved rows exactly. The recorder recovered four missing symbol-days and verified 16 in total. There were no missed forward decisions. The first eligible capture is 21 December 2026 at 00:03 UTC.
* The plan view now calculates charges separately for the stop and target, flags first targets that cannot pay for execution, and labels missing funding. The risk calculator and discretionary plans share the same calculation.
* [Adaptive learning](ADAPTIVE-LEARNING.md) separates forward paper trades, imported records and dashboard simulations. It shows which costs erased gains and when trading costs exceeded the entire stop distance. Previously settled losses can inform a future challenger only with sufficient comparable history. A replacement must beat the active policy and cash for each market after both normal and doubled costs. Each half of that market's prospective observations must also be profitable.
* The Learning page now shows how many forward paper results remain after removing overlaps within each market. The same sample is priced again with fees and slippage doubled. The app records these outcomes separately from the Phase 25 study. Local ledger details stay out of the published research files.
* Binance remains the live price source. The additional archives were used for offline training, quality checks and simulation. The registered holdout from March 2025 through October 2026 remains excluded.

## Why the fast plans lost money

The [earlier confidence study](CONFIDENCE-STUDY.md) replayed raw engine plans from 25 November through 16 December 2026 UTC. These simulations include intervals that the app can already classify as informational. They describe the raw plans, with no claim about an account balance or a user's executed trades.

The five-minute comparison used a one-bar entry delay, a maximum of 48 bars in the position and one position at a time within each market. The table keeps the same fills and position fractions and recalculates compounded returns with different one-way execution charges. Funding is included in every column. One basis point is 0.01%.

| Market | Trades | Zero cost | 2 bp | 6 bp | 12 bp | First-target hits that lost money |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BTC spot | 137 | −3.62% | −6.09% | −10.85% | −17.54% | 14 |
| ETH spot | 128 | +3.05% | +0.66% | −3.95% | −10.47% | 12 |
| Gold perpetual | 263 | +1.51% | −5.71% | −18.65% | −34.82% | 68 |
| Silver perpetual | 250 | −2.72% | −7.75% | −17.05% | −29.28% | 32 |

* **Turnover** was most damaging on gold. Price changes contributed +1.48 percentage points on the changing balance. Modeled fees took 30.25 points, slippage took 6.05 and funding cost about 0.003. Of 263 entries, 153 had a first target inside the estimated round-trip charge.
* **Entry quality** also mattered. BTC and silver lost even at zero fees and slippage. The break-even all-in charge per side was about 0.41 bp for gold and 2.56 bp for ETH. All four lost at 6 bp. The default 12 bp combines 10 bp of fees and 2 bp of slippage per side. These are sensitivity assumptions, independent of a particular account tier.
* **Win rate** can mislead. Across the four samples, 126 first-target hits still lost money. A 50% directional hit rate means half of the scored moving bars had the predicted direction. Profit depends on the size of the gains, losses and costs. A high hit rate alone cannot establish an advantage.
* **Filtering** reduced losses. The earlier cost and stop filter improved 42 of 48 cases and tied six. Only four filtered cases were profitable, two from the same two gold trades. The repeated-loss veto had mixed results and did not qualify for activation.

The [cost decomposition](cost-attribution.csv) includes every charge scenario, turnover, losing stops and break-even rate. Contributions use the actual simulated balance before each fill. A return at a different fee rate compounds its own sequence of balances.

## Main strategy comparisons

Returns are cumulative, with no annualization or pooling across markets. History covers 1 January 2020 through 28 February 2025. The recent test covers 25 November through 16 December 2026. All windows were previously examined in research. They do not replace a fresh forward trial.

| Binance spot | Raw engine | Alternative | Alternative fills | Net | Double costs | Positive full years | Recent net |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| BTC 1h | −71.64% | Breakout | 435 | +7.90% | −5.14% | 3/5 | −0.50% |
| BTC 4h | −15.01% | Breakout | 119 | +10.92% | +8.67% | 5/5 | No trades |
| ETH 1h | −71.25% | Both models agree | 139 | +10.15% | +6.85% | 4/5 | No trades |
| ETH 4h | −18.96% | Breakout | 109 | +7.14% | +5.64% | 4/5 | No trades |

The table highlights informative cases from the [full comparison](expanded-results.csv). The shared starting capital is one unit per strategy. Each policy has its own eligibility, risk size and holding period. The raw engine in this experiment uses a minute of entry delay and minute-level barriers. Its results differ from the earlier one-chart-bar study above.

### How reliable was the four-hour BTC result?

* The five full years returned +3.72%, +0.81%, +0.71%, +2.48% and +2.76%. January–February 2025 contributed just +0.026% on two trades and fell to −0.020% at doubled costs. The maximum drawdown based on closed trades was 1.52%. Minute-close marks raised it to 1.89%. Neither measure captures every intraminute move.
* Removing the three highest returns left +9.01%. Charging at least a full planned loss for each of five positions crossing a gap left +8.81%. Using only the raw engine's eligible timestamps and full expiry window left 113 fills and +8.30%, or +6.22% at double costs. ETH returned +7.38% on the matched clock, with a loss in early 2025.
* On separately published Binance four-hour candles, BTC earned +12.79%. Varying one lookback, execution delay or volatility distance at a time produced +9.43% to +13.23%. A full extra bar of delay or a tighter stop produced a losing calendar year. These variations are sensitivity tests.
* A 28-day paired block bootstrap with 10,000 draws gave a descriptive 95% range of +2.40% to +20.74% for the BTC strategy. The paired improvement over the engine ranged from +13.67 to +37.40 percentage points. These intervals omit selection uncertainty across strategies. They cannot justify deployment.
* Rotating entry times within each year while keeping stop, target and position constraints gave a median +3.50% on BTC. Of 5,000 rotations, 103 matched or exceeded the observed result. On ETH, 384 did. This post-selection diagnostic is sensitive to market regime and missing bars.
* Full buy-and-hold delivered +1,069.49% for BTC and +1,628.26% for ETH, with daily sampled drawdowns of 76.63% and 79.30%. The breakout strategies averaged only 1.19% and 0.96% of equity in entry notional across the whole period. Daily rebalancing to those fractions produced +4.23% and +4.56%. The fractions were measured after the experiment and do not match every risk.

### Gold and silver

Historical spot proxies and recent exchange perpetuals have different spreads, trading hours and funding. The table separates them. The historical columns use actual Dukascopy bid and ask quotes plus the modeled charges. Only the recent columns include Binance perpetual funding.

| 4h rule | Historical spot proxy | Historical fills | Recent raw Binance engine | Recent rule | Recent double costs | Recent fills |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gold reversal | −25.25% | 614 | −1.57% | +0.52% | +0.19% | 7 |
| Silver pullback | −15.57% | 458 | −0.49% | +0.41% | +0.31% | 7 |

The attractive recent results came from just seven positions per metal, with losses in every full historical year. The only recent exchange variant with a positive return and at least 30 trades was the one-hour silver engine with a full-bar delay. It earned +0.19% on 35 trades, then lost 1.88% under double costs. The earlier provisional silver result from a later session cutoff was discarded. The final historical one-hour silver boosting test lost 0.18% on eight trades after requiring same-day settlement.

The additional [24-hour and 72-hour tests](expanded-swing.csv) used paired-market confirmation. BTC's 24-hour confirmed breakout gained 2.47% on 120 historical trades. ETH's 72-hour version gained 5.13% on 97 and lost 0.25% in early 2025. Neither produced a recent trade. Every recent metal variation that traded lost money. Older metal quotes supported [return forecasting](expanded-swing-forecasts.csv) only for these longer holds because overnight perpetual funding was unavailable.

## Did more training data help?

The [paired history test](expanded-length.csv) kept the model type, feature set, six-month calibration sample, embargo, decision times and cost assumptions fixed. It varied the history available before calibration. The two-year comparison includes those six months. The table reports the final number of training examples per model family, summed over timeframes and directions. A minute can inform many observations. The counts do not represent independent trades.

Brier error measures how closely the predicted probability of a net win matched the actual outcome on usable plans. Lower is better. The averages weight ridge and gradient boosting equally, then weight the market's timeframe and direction samples by their number of scored outcomes. The final four columns compare the two-year fit with the expanding fit.

| Market | Two-year examples | Expanded examples | Historical error, two years | Historical error, expanded | Recent error, two years | Recent error, expanded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BTC | 16,113 | 61,273 | 0.24223 | 0.24151 | 0.20169 | 0.21701 |
| ETH | 16,117 | 60,890 | 0.23404 | 0.23327 | 0.19603 | 0.19511 |
| Gold | 57,372 | 508,399 | 0.19909 | 0.19850 | 0.23093 | 0.23005 |
| Silver | 57,413 | 424,704 | 0.19503 | 0.19421 | 0.25400 | 0.24932 |

The largest recent improvement was on silver. BTC deteriorated. Historical error fell slightly on all four, but predicting an unprofitable trade correctly can improve this score without opening any profitable positions. The [calibration table](expanded-calibration.csv) also compares each fit with its calibration-period win rate. On recent gold, the shorter Dukascopy-only ridge fit scored 0.22925 versus 0.23021 with the older quotes. Silver showed the reverse at 0.25132 versus 0.25036. There is no single best training length across markets.

The earlier [directional comparisons](METALS-TRANSFER.md) used a different target, the sign of the next 15-minute return. Gold ridge scored 50.19%, XGBoost 48.86% and LightGBM 48.43%. Silver scored 50.52%, 49.95% and 49.48%. Neither tree model nor an extra feature group reliably improved on ridge. The expanded profit study used ridge and histogram gradient boosting to estimate returns under stressed costs.

## Data quality

The main historical panel contains 20,649,878 accepted one-minute records before warm-up and model filters. The old and recent windows remain separate. No missing prices were filled in.

| Input | Period | Accepted minutes | Use |
| --- | --- | ---: | --- |
| Binance BTCUSDT | Aug 2017–Feb 2025 | 3,914,205 | Spot inputs and execution |
| Binance ETHUSDT | Aug 2017–Feb 2025 | 3,909,630 | Spot inputs and execution |
| Dukascopy gold | Jan 2016–Feb 2025 | 3,244,339 | Intraday bid and ask |
| Dukascopy silver | Jan 2016–Feb 2025 | 3,169,636 | Intraday bid and ask |
| Earlier gold quotes | Mar 2006–Dec 2015 | 3,375,870 | Training only |
| Earlier silver quotes | Mar 2006–Dec 2015 | 3,036,198 | Training only |

* The [Binance public archives](https://github.com/binance/binance-public-data) supplied 7,911,037 historical spot rows. Timestamp, OHLCV and duplicate checks rejected 43,204. Matching against separate 15-minute archives excluded another 43,998 minutes in disputed or incomplete buckets. A new contiguous run needs 96 prior chart bars for features and 120 total bars for the raw engine.
* The checksummed [Dukascopy mirror](https://huggingface.co/datasets/Henrik404/dukascopy-ticks/tree/5b39dfc0a8f0eb7196bf092807aba9a15912d54a) supplied 650,609,525 ticks. Their quarter-hour closing midpoints reproduced the earlier data. OANDA-labelled [gold](https://huggingface.co/datasets/bunqi/OANDA_XAUUSD_Gold) and [silver](https://huggingface.co/datasets/bunqi/OANDA_XAGUSD_Silver) mirrors were compared on 5,949,224 overlapping minutes. Hourly return correlations exceeded 0.996 in each annual comparison. Only their pre-2016 portions added training observations. Their missing spread and financing history precludes treating their simulated labels as tradable returns.
* November 1 through December 16, 2026 supplied 46 days of Binance input including warm-up. Gold and silver each use 276 [historical funding records](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History). See the [archive reconciliation](CONFIDENCE-STUDY.md) for the latest REST supplement and silver opening-price discrepancies.
* The [Kraken mirror](https://huggingface.co/datasets/tppetrov/kraken-ohlcvt-close-prices) added 9,652 older BTC and 5,057 older ETH training examples in a separate [24-hour direction test](expanded-external.csv). Historical BTC accuracy rose from 52.00% to 52.24%, while ETH fell from 51.12% to 50.59%. The [Bitstamp mirror](https://huggingface.co/datasets/mrorigo/btc_bitstamp_1min) had 1,736,369 traded minutes before August 2017. Its breakout result changed from +25.76% to −33.29% when 152 of 156 trades crossing gaps were charged at least one planned loss. This result is too sensitive to missing data to support trading.

Mirror hashes establish file identity. The original suppliers have not independently certified these copies or their redistribution rights. Raw data remains local. USD spot quotes never replace USDT exchange execution data.

## How the test works

* The [test plan](EXPANDED-TEST-PLAN.md) specifies 2020–22 development comparisons, 2023, 2024, January–February 2025 and a recent Binance check. Each annual refit uses outcomes fully observable before its 180-day calibration period. One-day gaps separate training, calibration and test periods. The recent transfer model was frozen using history before 1 March 2025.
* The raw engine, a cost and fill check, and a one-bar delay are compared where original Binance proposals exist. Alternative rules use a 20-bar breakout, trend, pullback or reversal. Forecast models use returns, range, trend, volatility, time of day and, for crypto, volume and taker flow. Model entries require a positive calibration slope, forecast net win probability of at least 45% and expected stressed return above 0.03R. Agreement requires positive forecasts from both models. A separate veto uses matured, non-overlapping outcomes for the same direction and trend.
* All simulated entries follow a completed decision by at least a minute. BTC and ETH are long or flat. Metals allow both directions. Buy at the ask and sell at the bid when historical quotes are available. New intraday metal rules require at least three hours before a 16:55 UTC cutoff. The code rejects any historical broker trade that crosses a UTC date. The raw Binance perpetual benchmark can hold longer with funding.
* Original plans retain their levels and expire after 48 chart bars. New stops use the greater of 2.5 average true ranges or 0.48% of the entry. The target is 2.5 times the stop distance. New crypto positions expire after 72 hours on 1h and 120 hours on 4h. Sizing targets 0.25% of equity at the cost-inclusive stop with at most one times equity in notional. Gaps and funding can increase losses. Stops win a tie with a target. Uncertain funding at an exit is charged when adverse and ignored when favorable.
* A historical pass requires positive returns in every full year, at least 100 fills, positive aggregate stressed performance and a positive early 2025 result. Recent qualification also requires at least 30 Binance fills, a positive doubled-cost return, no gap flags and a net gain over both cash and the original engine. The latest sample spans only 22 days. A strategy with no fills cannot qualify. Neither a proxy gain nor a retrospective pass would by itself authorize deployment.
* The [annual ledger](expanded-years.csv) contains 704 cases. Independent accounting and source-minute checks verified 54,497 positions, including entries, exits, price gaps, funding and doubled costs. Additional controls are in the [audit results](expanded-controls.json). Strategies share data and can make identical trades. Their position counts must not be treated as independent evidence.

## Verification

The final review checked 156 training panels. Re-exporting the eight expanded result files and the charge analysis produced identical file hashes. The simulation results remained unchanged when the dashboard gained its forward sample comparison.

The API passed 527 local tests plus five opt-in live provider checks. The research suite passed 115, the web suite 232 and the four shared packages 329, for 1,208 passing tests. Web type checking and the 36-page production build succeeded. The source selector, non-overlapping results and stress totals worked with keyboard input at widths of 320, 390, 768 and 1,440 pixels. The first browser run timed out on a 2.5-second interaction limit during concurrent tests. A repeat with a 15-second timeout passed at all widths.

Python formatting and lint checks passed for all changed files. The web linter reported two existing unused variables in `phase12.ts`. Research tests reported seven dependency deprecation warnings from the hidden Markov model library and two starting-parameter warnings from the ARIMA tests.

## Reproducing the analysis

Use the Windows checkout with its installed Node packages, API environment, isolated research environment and verified archive receipts. First reproduce the [matched metal inputs](METALS-TRANSFER.md) and [confidence study](CONFIDENCE-STUDY.md). The expanded run uses the existing Binance and Dukascopy manifests. Some steps can retrieve missing public archives. The original source revisions and local caches matter for reproduction.

To check the saved results without refitting, run `expanded_report.py` after setting the environment below. It verifies training inputs, coverage and strategy results against saved calculations, checks the 2,619 additional swing positions and exports the aggregate tables. The complete run also rebuilds the minute-level execution records and rechecks each path. Stop if a command fails, especially if an input hash has changed.

```powershell
$env:PYTHONPATH = "scripts/research;apps/api/src"
$env:OPENBLAS_NUM_THREADS = "1"
$env:OMP_NUM_THREADS = "1"
$api = "apps/api/.venv/Scripts/python.exe"
$ml = "data/quant-research/runtime/Scripts/python.exe"

function Invoke-StudyStep($python, $study, $arguments = @()) {
    & $python "scripts/research/$study.py" @arguments
    if ($LASTEXITCODE -ne 0) { throw "Failed study step $study" }
}
Invoke-StudyStep $api cost_attribution
foreach ($source in @("binance", "dukascopy", "oanda")) {
    Invoke-StudyStep $api expanded_history @($source)
}
Invoke-StudyStep $api expanded_replay
Invoke-StudyStep $api expanded_inputs
foreach ($feed in @("binance", "dukascopy", "oanda", "recent")) {
    Invoke-StudyStep $api expanded_execution @($feed)
}
Invoke-StudyStep $ml expanded_models @("crypto")
Invoke-StudyStep $ml expanded_models @("metals")
Invoke-StudyStep $api expanded_scores
Invoke-StudyStep $api expanded_audit
Invoke-StudyStep $api expanded_paths
Invoke-StudyStep $api expanded_controls
Invoke-StudyStep $ml expanded_length
Invoke-StudyStep $api native_sensitivity @("--download")
Invoke-StudyStep $api native_sensitivity
Invoke-StudyStep $api crypto_validation
Invoke-StudyStep $ml swing_transfer
Invoke-StudyStep $api expanded_report
```
