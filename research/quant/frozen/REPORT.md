# Frozen EMA strategies on BTC and ETH

**Keep both offline.** Over 22 months the frozen BTC account lost 53.30% and the frozen ETH account lost 51.99%. Both beat their own standalone EMA control. ETH showed the larger reduction in losses. Neither account recovered its starting capital.

[Protocol](PROTOCOL.md) · [Strategy lock](freeze.json) · [Model](ema-2025-02.txt) · [Metrics and data hashes](validation.json) · [Trade ledger](trades.csv) · [Monthly returns](monthly.csv)

## What was held out

The earlier [funded experiment](../FUNDED.md) ended February 28, 2025. The asset-specific rules were chosen using that experiment. The last outcome used to fit, calibrate or tune the February checkpoint ended January 30, 2025 at 20:00 UTC. We sealed the checkpoint, feature order, calibration, sizing, threshold, costs and test protocol before this replay. The lock records the actual freeze date of January 1, 2027 UTC.

The test ran from March 1, 2025 through December 31, 2026 UTC. These outcomes were unseen by the fitted model and excluded from strategy selection in this EMA study. **This is a retrospective test.** Other repository studies had already used part of the period. The [research policy](../../../docs/MODEL-DESIGN.md) treats the old holdout as spent. These results cannot supply fresh post-freeze evidence or justify live deployment. The original holdout flag and scores remain intact.

## Results after costs

Each account starts flat with 10,000 USDT. Returns compound continuously across months. Drawdowns use four-hour equity marks. Sharpe uses 2,190 bars per year and a zero risk-free rate. Allocation averages the entry weight carried at each close, including flat periods.

| Contract | Rule | Net return | Final USDT | Max drawdown | Sharpe | Trades | Mean allocation |
|---|---|---:|---:|---:|---:|---:|---:|
| BTCUSDT | Standalone EMA | −59.63% | 4,037.25 | 61.72% | −0.97 | 198 | 99.98% |
| BTCUSDT | EMA with ML sizing | −53.30% | 4,670.48 | 57.28% | −0.95 | 198 | 87.89% |
| ETHUSDT | Standalone EMA | −83.40% | 1,660.31 | 84.38% | −1.30 | 222 | 99.98% |
| ETHUSDT | EMA with ML filtering and sizing | −51.99% | 4,800.75 | 62.43% | −0.50 | 169 | 78.61% |

**BTC** gained 6.33 percentage points relative to EMA and did better in 14 of 22 months. It downsized 138 entries and skipped none. The win rate stayed at 25.76% and profit factor was about 0.76 for both. Lower exposure reduced the damage. This comparison cannot isolate predictive skill from the benefit of simply taking less risk.

**ETH** gained 31.40 percentage points relative to EMA and did better in 19 of 22 months. It skipped 46 losing and seven winning trades, then downsized 108 of the 169 accepted entries. The win rate rose from 21.17% to 23.67% and profit factor rose from 0.71 to 0.88. The strategy still lost money on average. The combined comparison measures filtering and sizing together.

For each asset, the statistic is log of frozen ending equity divided by EMA ending equity. We resampled the paired four-hour log return differences in 14-day circular blocks, using 4,000 draws and a fixed seed. The 97.5% intervals adjust for the two comparisons in this replay only. BTC measured 0.146 with an interval of −0.088 to 0.374, which includes zero. ETH measured 1.062 with an interval of 0.240 to 1.841. ETH's relative improvement held up in this analysis. The intervals do not account for the wider history of research or establish positive expected returns.

## Where the money went

All amounts are USDT. Raw price P&L uses unadjusted opens and the scheduled terminal close at the units actually simulated. Deduct both cost columns and add signed funding to get net P&L. The ledger already includes spread and impact in its fills. Rounding may change the totals by a cent.

| Account | Raw price P&L | Commission | Spread and impact | Net funding | Net P&L |
|---|---:|---:|---:|---:|---:|
| BTC EMA | −3,723.75 | 1,289.54 | 950.35 | +0.89 | −5,962.75 |
| BTC frozen | −3,276.18 | 1,190.52 | 871.24 | +8.41 | −5,329.52 |
| ETH EMA | −6,214.54 | 1,009.78 | 1,019.55 | −95.83 | −8,339.69 |
| ETH frozen | −2,886.86 | 1,109.43 | 1,066.80 | −136.16 | −5,199.25 |

Price movements alone produced losses on all four realized position paths. BTC spent less on execution when downsized. ETH paid more in absolute costs despite fewer trades because the account often retained more capital to deploy.

**Observed inputs.** Each contract has 4,026 complete four-hour bars and 2,013 historical [Binance funding records](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History) with direct mark prices. The loader checks receipt hashes, timestamps and coverage, and cross-checks 1,920 rates per asset against a separate archive representation. The maximum timestamp delay was 26 ms. There are no imputed test marks. Earlier training labels used the mark reconstruction documented in the [prior study](../FUNDED.md).

**Simulated payments.** Each settlement applies minus the signed contract units times the historical mark times the [realized funding rate](https://www.binance.com/en/support/faq/detail/360033525031). The initial settlement occurs while flat. Each EMA control and frozen BTC held positions through 2,012 settlements. Frozen ETH held positions through 1,697. An outgoing position pays or receives funding at a simultaneous reversal.

**Execution assumptions.** The locked 5 bp taker fee per fill follows the [Binance regular taker example](https://www.binance.com/en-UZ/support/faq/detail/360033544231). Both entry and exit pay commission on their own filled notional. Each fill also incurs 1 bp half-spread and 0.03 times trailing return volatility as adverse slippage. No orders were submitted. Account-specific commissions, historical bid/ask quotes and actual slippage were unavailable. The simulator uses fractional units and excludes exchange lot rounding, latency and liquidation mechanics.

| Sensitivity | BTC EMA | BTC frozen | ETH EMA | ETH frozen |
|---|---:|---:|---:|---:|
| No funding | −59.74% | −53.46% | −83.15% | −51.29% |
| Incoming position owns coincident funding | −59.69% | −53.36% | −83.45% | −52.10% |
| Double commission, spread and slippage | −71.40% | −65.25% | −89.31% | −64.43% |

All sensitivities retain the same decisions. Each recalculates account equity and the units purchased on subsequent entries.

## Rules and verification

The 9/21 EMA sets every side and reversal on closed four-hour candles. Daily and weekly features use completed bars. The first decision follows the first complete test bar. Orders fill at the next open, with fixed units until the next reversal or scheduled final close. The model remains unchanged for the full chronological walk-forward replay.

For loss probability `p`, size is `clip((1 − p) / (1 − 0.6496200437300178), 0.25, 1)` times entry equity. BTC always enters. ETH stays flat until the next reversal if `p > 0.7408753034416121`. No ML output can reverse the EMA side.

The [runner](../validate_frozen.py) rejects a changed lock, checkpoint or frozen source. Two accounting calculations agree on every primary four-hour equity change. The [tests](../test_frozen.py) independently assign settlements from the raw timestamps, recompute both commissions and account paths, and reconcile monthly returns to final equity. Rebuilding the features with all of 2026 removed reproduces the original February 2025 predictions and the replay's March–December 2025 predictions within numerical tolerance. A second complete run produced identical CSV and JSON files.

From the repository root with the [research environment](../README.md#reproduction) and the local Phase 23, 24 and 28 archives, run the following. New results go to `artifacts/quant-frozen` by default.

```powershell
$env:PYTHONPATH = "apps/api/src"
$python = "artifacts/quant-env/Scripts/python"
& $python -m research.quant.validate_frozen
& $python -m pytest research/quant -q
```
