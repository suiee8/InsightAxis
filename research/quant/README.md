# Multi-timeframe quant research

**Latest comparison** · [Frozen BTC sizing and ETH filtering with sizing](frozen/REPORT.md). Both lost less than standalone EMA during March 2025 through December 2026. Each lost over half its starting equity.

**Earlier comparison** · [Standalone EMA versus ML filtering and sizing with historical funding](FUNDED.md). EMA determines every direction and exit. The earlier experiments below are retained for reference.

**Follow-up** · [Ablations, twelve-asset training and the extended walk-forward comparison](STUDY.md) · [Comparison CSV](summary.csv). The original two-fold evidence below is preserved for reproduction.

**Decision: keep the model offline.** It sat out the first fold. During the second fold it lost money on BTC and gained less than the native EMA on ETH. Its lower drawdown coincided with far less exposure. This comparison does not establish an edge. The [audit](AUDIT.md) explains the original engines and the [machine-readable results](results.json) include every fold, horizon, asset and observed regime.

## Recorded comparison

Each fold is 2,190 four-hour bars. The first starts at the January 2, 2023 04:00 UTC close. The second starts at the January 2, 2024 04:00 UTC close and ends January 1, 2025 00:00 UTC. Each asset starts flat with its own unit of equity. Percentages are net account returns.

| Fold | Perpetual | Native EMA | EMA with barriers | Upgraded | Upgraded trades | Upgraded max drawdown | Upgraded Sharpe |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | BTCUSDT | +47.29% | −41.43% | 0.00% | 0 | 0.00% | — |
| 1 | ETHUSDT | −31.51% | −76.80% | 0.00% | 0 | 0.00% | — |
| 2 | BTCUSDT | +54.06% | −41.75% | −1.56% | 20 | 1.89% | −1.09 |
| 2 | ETHUSDT | +75.02% | −68.32% | +1.74% | 34 | 1.36% | 0.94 |

- **Native EMA** calls the repository's 9/21 EMA signal with shorts enabled and its original next-open simulator, 5 bp commission per side, 2 bp slippage and terminal liquidation. This represents the API strategy, not the full chart analyst or the frozen Phase 6 study.
- **EMA with barriers** keeps the signal and full sizing but uses the same stops, clock, spreads and slippage as the upgrade. Re-entry after a barrier increases turnover substantially. Treat this as a control for execution assumptions.
- **Upgraded** uses the calibrated filter and fractional sizing. The gate accepted no threshold in fold 1 and selected 0.35 in fold 2. Its nominal 80% interval at 12 bars covered about 76–77% of outcomes. Coverage and pinball loss use all eligible forecasts, including abstentions. There are no distribution forecasts for the EMA.
- Regime rows attribute complete trades to the regime at the decision close, with zero returns during other trades. Ratios use marked four-hour returns, zero risk-free rate and 2,190 bars per year. Undefined statistics are null. No funding, borrow, market depth, partial fills or queue modeling. History was previously studied. No independent holdout, new live observation or inference about statistical significance.

## Reproduction

From the repository root on Windows with Python 3.13 and uv, using a separate environment so the web API stays lightweight:

```powershell
uv venv --python 3.13 artifacts/quant-env
uv pip install --python artifacts/quant-env -r research/quant/requirements.txt
$env:PYTHONPATH = "apps/api/src"
artifacts/quant-env/Scripts/python -m pytest research/quant -q
artifacts/quant-env/Scripts/python -m research.quant.validate_frozen
```

The frozen replay requires the local archives listed in the [report](frozen/REPORT.md). It uses a NumPy scorer restricted to the original checkpoint and runs without LightGBM. The source check maps only the reviewed import and checkpoint-writer changes back to their original spelling to verify the sealed source hashes. Tests that require private data or a historical refit skip when unavailable.

### Historical training only

LightGBM 4.7.0 is affected by [GHSA-fhjh-xqqj-cjf5](https://github.com/advisories/GHSA-fhjh-xqqj-cjf5). Leave it out of routine installations. The following optional steps reproduce the original training environment on a disposable machine with trusted data and no credentials. The training adapter allows in-memory fits and ordinary predictions. Never import external models or request SHAP contributions. Environment isolation alone does not patch the library.

```powershell
uv venv --python 3.13 artifacts/quant-refit
uv pip install --python artifacts/quant-refit -r research/quant/requirements.txt lightgbm==4.7.0
$env:PYTHONPATH = "apps/api/src"
$env:INSIGHTAXIS_OFFLINE_REFIT = "1"
try {
    artifacts/quant-refit/Scripts/python -m pytest research/quant -q
    artifacts/quant-refit/Scripts/python -m research.quant --output artifacts/quant-results.json
} finally {
    Remove-Item Env:INSIGHTAXIS_OFFLINE_REFIT
}
```

The CLI needs the local Phase 23 Binance UM archive at `data/quant-research/phase23/klines/um` or `--root`. Inputs are private and excluded from Git. Tests generate fixtures locally. The command converts open milliseconds to close milliseconds, collapses identical OHLCV duplicates, rejects conflicts and gaps, and checks both edges. It reads 10,962 bars per instrument from 2020 through 2024. It never reaches the March 2025 holdout. Use `--rolling` for fixed training width. The recorded run used expanding history, CPU, seed 17 and three epochs. Numeric results can vary across builds.

## Pipeline and timing

1. Compute log returns, fixed-width fractional differences (48 taps, order 0.4, DC corrected), adaptive Kalman level, Wilder ATR(14) geometry, EWMA variance and relative volume. Fractional differentiation does not guarantee stationarity on every asset. ADX, efficiency, rolling Hurst and volatility rank distinguish trend, range, stress and warm-up. The top volatility tail abstains.
2. Three ATR reversal scales stamp the extreme and its confirmation separately. PIP selects salient confirmed points over a trailing segment. Patterns need a fresh close crossing and a volume z-score of at least 1 or range of at least 1.35 prior ATR. Impulse counts through waves 3–5 enforce the applicable hard rules, flag diagonal overlap separately and score Fibonacci fit and pivot RSI. Counts expire on invalidation. Softmax confidence is relative to competing counts and a no-count alternative. It has no empirical probability interpretation.
3. Context is joined backward on UTC close, including equality. Only complete UTC daily and Monday-anchored weekly buckets are available. Levels are trailing range boundaries expressed in execution ATR. No missing prehistory is backfilled. Each 48-bar window ends at its decision close. Shared attention acts independently on six patches per channel. The readout combines channel states with ticker, asset class and pattern embeddings. Targets are log close changes divided by current EWMA volatility at 1, 6 and 12 bars. Pinball loss fits ordered P10/P25/P50/P75/P90. The auxiliary event is a high being the first confirmed small-degree turn within 12 bars.
4. Split eligible training timestamps 50/25/12.5/12.5 percent for PatchTST, regularized LightGBM, Platt calibration and threshold selection. Purge the full maximum label horizon and embargo one base bar at each boundary. This conservatively covers early barrier exits. Sample weights average inverse overlap per asset. The three-fold purged classifier diagnostic uses actual event end times and can train on later rows within that block. Its scores never select a forward model. Forward Brier scores use calibrated candidate probabilities.
5. Choose the highest positive mean net trade return scaled by square root of count over standard deviation, subject to ten trades, on the threshold block only. Otherwise stay flat. Enter at the next open. Profit and stop are 2 and 1.5 decision sigmas in signed log space from the open. Check gaps first, then stop before profit on ambiguous bars. Time out at the open of bar 12. Both fills include half a 2 bp spread, impact of 0.03 times sigma, and 5 bp commission. Weight equals calibrated probability times 0.005 divided by sigma, capped at one. Positions cannot overlap within a symbol.

## Other assets and clocks

Use a fresh snapshot directory. Pass finalized point-in-time bars with integer UTC `close_time` in milliseconds and numeric `o,h,l,c,v`. An optional `closed` column must be true. Use distinct safe identifiers for venues and instruments. Supply native close times and exchange calendars for session markets. The caller is responsible for point-in-time universe membership, contract rolls, adjustment vintages and data availability.

```python
from research.quant.data import partition
from research.quant.experiment import Experiment

run = Experiment(cache, timeframe="15m", higher=("1h", "4h", "1d", "1w"))
try:
    for ticker, asset_class, frame in universe:
        partition(snapshot, frame, ticker, asset_class, "15m")
        run.add(snapshot, ticker, start_ms, stop_ms)
    report = run.run(initial=100_000, test=10_000)
    latest = run.forecast(ticker)
finally:
    run.close()
```

The sample expects caller-supplied paths, dates and an iterable of frames. For native context partition each timeframe and set `native=True`. Set `continuous=False` for scheduled closures after separately checking the exchange calendar. For volume or approximate dollar bars pass `clock={"mode":"dollar","threshold":1000000}` to add. Whole input bars close the bucket, and the residual incomplete bucket is discarded. Provide a suitable ex ante `annual` frequency for session or information bars. Use a separate experiment per execution clock.

DuckDB prunes by instrument, timeframe and requested dates. Sequence tensors are memory-mapped and windows are built on demand. Preprocessing still materializes one instrument at a time and split metadata remains in RAM. Broad-universe scale has not been benchmarked. Use a dedicated writable cache per experiment.

For an optional zero-shot blend, pass `adapter=ChronosMacro(pipeline)` from model.py to run with a compatible [Chronos-2 pipeline](https://github.com/amazon-science/chronos-forecasting/blob/main/src/chronos/chronos2/pipeline.py). Only the longest horizon is blended. Verify the checkpoint's training cutoff first. The recorded experiment excludes pretrained weights. Tests use a stub for the adapter.
