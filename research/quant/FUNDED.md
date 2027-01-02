# EMA with a loss filter and variable sizing

**Result.** Filtering and sizing reduced drawdown on both contracts. They gave up 1.33 percentage points of BTC return and improved ETH by 26.62 points. The ETH account still experienced a 50.76% drawdown. The evidence is insufficient to promote the combined rule to live trading.

[EMA trade ledger](ema-legs.csv) · [Monthly fits, account metrics and data checks](ema-results.json) · [Runner](ema_funded.py) · [Funding loader](funding.py)

## Main result

November 1, 2023 through February 28, 2025 UTC, 16 monthly decisions about model parameters. Each account starts with 10,000 USDT. Returns include commission, spread, modeled slippage and historical funding. Negative net funding is a payment. All 1,457 funding boundaries reached by each always-invested baseline have direct Binance funding marks.

| Market | Rule | Return | Max drawdown | Sharpe | Trades | Net funding, USDT |
|---|---|---:|---:|---:|---:|---:|
| BTC | Standalone EMA | +31.18% | 29.55% | 0.66 | 114 | −561.64 |
| BTC | Filter only | +26.49% | 26.22% | 0.63 | 85 | −107.70 |
| BTC | Size only | +34.87% | 25.58% | 0.73 | 114 | −441.00 |
| BTC | Filter and size | +29.85% | 22.88% | 0.69 | 85 | −112.45 |
| ETH | Standalone EMA | −25.56% | 61.71% | −0.07 | 138 | −600.11 |
| ETH | Filter only | −3.46% | 54.58% | 0.23 | 103 | −512.76 |
| ETH | Size only | −12.72% | 55.40% | 0.09 | 138 | −583.44 |
| ETH | Filter and size | +1.06% | 50.76% | 0.27 | 103 | −500.51 |

The filter skipped 23 losing and six winning BTC trades, and 28 losing and seven winning ETH trades. Across the two accounts 79.7% of vetoes avoided a loss, compared with 71.4% losing trades before filtering. Losing-trade counts ignore payoff magnitude. BTC illustrates the cost of missing large winners. Sizing alone had the highest BTC return on this sample. Choosing a different arm for each asset after seeing these results would bias the comparison.

With the same trade schedule and no funding, BTC returned +37.46% standalone and +30.93% combined. ETH returned −21.41% and +5.37%. Actual funding payments depend on the simulated equity path, so ratios of cash payments to initial equity need not equal the change in compound returns.

## Robustness and earlier periods

The fully direct check fits labels only from November 2023 onward, starting with 32 mature training legs. It runs July 1, 2024 through February 28, 2025. It overlaps the main window. BTC returned +23.41% standalone and +17.19% combined. ETH returned −35.29% and −12.43%. Combined drawdowns were 17.31% and 35.61% respectively. The directional trade-off persisted.

The paired mean log-growth advantage of the combined rule was 0.148 in the main window. A 95% interval from 4,000 synchronous circular 14-day block resamples was [−0.360, +0.614]. The direct check gave 0.125 with interval [−0.306, +0.573]. Both include zero. These are descriptive intervals conditional on the fitted policies. They do not account for previous historical research or refitting uncertainty. All intervals and all model variants are retained in the JSON.

For comparability with the earlier study, the runner also restarts each original window flat. These returns overlap the main and direct checks and must not be combined with them.

| Original window | BTC EMA | BTC combined | ETH EMA | ETH combined |
|---|---:|---:|---:|---:|
| First 365 days from Jan 2, 2023 | +41.70% | +44.55% | −35.47% | −30.00% |
| Next 365 days from Jan 2, 2024 | +42.59% | +23.09% | +59.51% | +79.31% |
| Jan–Feb 2025 | +1.90% | +4.99% | −35.29% | −25.15% |

The first historical window used reconstructed prices for 906 baseline funding events per asset. The remaining windows used direct marks in evaluation. Switching off funding reproduces the previous cost-matched EMA baseline's trade counts and returns for all six market windows.

## Protocol fixed before the backtest

Direction is always the existing 9/21 EMA, long or short. At the first decision in a reporting window and at each subsequent reversal, ML may veto the new position or reduce its initial size. A veto leaves the account flat until the next EMA reversal. Size remains fixed in contract units until the EMA reverses. Trades persist across monthly model refreshes. All arms use the same next-open fills, spreads, slippage and fees. There are no ML direction calls, stops, profit targets, or mid-leg rebalancing.

- **Primary** uses BTCUSDT and ETHUSDT perpetuals, four-hour bars and monthly expanding fits. Evaluate November 2023 through February 2025 with published settlement marks for all evaluation cash flows.
- **Direct-only check** starts training labels in November 2023 and evaluates July 2024 through February 2025. Every training and evaluation settlement uses the funding record's own price. Older candles may warm up technical features.
- **Historical comparison** additionally runs the same three windows as the previous study with separate flat starts. For early labels or early historical replays where Binance left the funding mark blank, use the observed Binance mark-price candle open at that funding boundary. Report these counts separately. No zero-filled events.
- Compare full-size standalone EMA, filter only, sizing only, and both. Refit loss probabilities on settled EMA legs with costs and carry. Reserve two successive three-month blocks for calibration and parameter selection. Purge crossing trades and leave a four-hour embargo. Freeze parameters for each next month. Do not select the best variant on the evaluation results.
- Evaluate alternative funding/fill ordering and zero carry holding trades and weights fixed. Preserve previous studies. Keep the live application and the repository's March holdout unchanged.

## Implementation

Use four-hour close decisions, look back only at completed daily and weekly context, and fill on the next four-hour open. Contiguous candles have the same wall-clock time for a close and the following open. The ledger records both, and uses the next candle's opening price. Each window starts flat, takes the current EMA side after its first close, and liquidates at the scheduled last close. Commission is 5 bp per side and the fill adjustment is half a 2 bp spread plus 0.03 times current EWMA volatility. These execution assumptions are the same for all arms. No leverage, interest on idle cash, market depth, liquidation engine or latency simulation.

Each month a shared regularized LightGBM classifier estimates the probability that the next EMA leg loses money after costs and funding. Features include the known EMA side, trend alignment, volatility, efficiency, momentum and confirmed structure. Future funding is used solely for realized cash flows and training labels. The classifier can learn from earlier hypothetical EMA trades even if the prior filter vetoed them. It has no authority over direction or exits.

The expanding fit ends before a three-month calibration block followed by a three-month selection block. Remove trades that cross a boundary. Reserve one additional four-hour embargo after the bar containing each exit. The calibration block adjusts the logit intercept to a smoothed observed loss fraction. The selection block tests veto cutoffs at the 70th, 80th and 90th percentiles of calibrated risk, floored at 0.5, and size exponents 0.5 and 1. Pick the combination with highest average log growth less half the trade-close drawdown across the two validation accounts. All four arms share those fitted settings.

If estimated loss probability exceeds the cutoff, the combined allocation is zero. Otherwise use the ratio of estimated win probability to the win probability at the calibration set's lower quartile of loss risk. Raise that ratio to the selected exponent and bound the weight to 25–100% of available equity. The size-only arm ignores the veto. The filter-only arm uses full exposure on accepted trades. The JSON records all grid results, cutoffs, label ends and sample sizes.

## Funding evidence

Per [Binance's funding calculation](https://www.binance.com/en/support/faq/detail/360033525031), apply signed cash flow equal to minus the EMA side times held base units times the funding mark times the realized rate. The source is the repository's archived [USD-M funding history](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History). Check receipt digests and match 5,658 events per instrument from January 2020 through February 2025 to the independent archive representation. Rates may be negative. Do not infer a missing payment from a neighboring observation.

The earliest 4,198 records per asset lack a funding mark. Use the Binance five-minute mark-price candle open at that boundary for those earlier labels and the historical sensitivity only. Ten missing symbol-days were recovered from [Binance public market data](https://data.binance.vision/) using published checksums. The JSON records each URL and hash. On the 1,460 overlapping marked observations per asset, median absolute price error was zero, maximum 2.40 bp BTC and 3.64 bp ETH. These comparisons do not prove equality on the earlier dates.

Reported timestamps lag the eight-hour clock by 0–47 ms. The primary convention settles against the incumbent before a simultaneous next-open reversal. An alternative settles against the incoming position. In the main comparison that alternative gave BTC +31.30% standalone and +29.93% combined, and ETH −25.59% and +1.04%. Results are historical simulations with actual rates, not exchange account statements.

## Reproduce

From the repository root with the [research environment](README.md#historical-training-only) and private Phase 23 and 24 archives available, run the following. The first run downloads any absent daily files and checksum sidecars to an isolated cache.

```powershell
$env:PYTHONPATH = "apps/api/src"
# Only in the disposable historical training environment described in README.md.
$python = "artifacts/quant-refit/Scripts/python"
$env:INSIGHTAXIS_OFFLINE_REFIT = "1"
& $python -m research.quant.ema_funded
& $python -m pytest research/quant -q
Remove-Item Env:INSIGHTAXIS_OFFLINE_REFIT
```

Default outputs are under artifacts/quant-funded, including 26 extended and eight direct-only LightGBM files in models. The checked-in CSV and JSON contain the recorded comparison. Use --root, --out, --marks and --checkpoints to override locations. The funding-off control holds decisions fixed, including the funding-aware training labels. This isolates realized cash flows.
