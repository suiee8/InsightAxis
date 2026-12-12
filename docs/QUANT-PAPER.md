# Quantitative paper studies

Analyze marks the engine's entry zone, stop, invalidation, and take-profit levels. Fibonacci uses the most recent confirmed opposing swings and dates each level from the close that confirmed its anchors. The paper assessment reads the recorded observation for the same instrument, interval, and candle. Use **Paper model levels** under **On the chart** when the paper study proposes a setup.

The Learning page shows capture and settlement coverage for four independent 15m, 1h, 4h and 1d studies. Each uses a 48-candle horizon and the first open strictly after capture. BTC and ETH paper simulations are long-or-cash on spot. Gold and silver use perpetual contracts with comparable recorded funding. The preceding four-hour study keeps its original ledger and watch.

## Evidence

Research compares the frozen engine against alternate stops and take-profit levels taken from the engine's facts. A candidate must meet minimum stop-distance, reward-to-risk and friction rules. Ridge regression estimates net return. Calibrated logistic regression estimates target-before-stop, invalidation or expiry. Training, calibration and validation use a minimum of 30, 60 and 30 independent outcomes respectively, with gaps between folds and complete warm-up receipts. Calibration bands need 30 observations before showing an estimate. The locked validation compares calibration, net return, doubled costs, drawdown and a paired block interval before a new model can start prospective paper evaluation. Paper outputs are versioned and recorded at capture for subsequent settlement.

The offline forecast runner compares ridge, ARIMA, Kalman filtering, GARCH, HAR-RV, quantile regression, HMM, PCA, VAR and gradient boosted trees on later candles. A return forecast or measured volatility is distinct from a trade probability. OU requires a defined mean-reverting spread. Hawkes requires ordered event timestamps and Avellaneda–Stoikov requires a quoting and inventory study. LSTM remains deferred until independent results justify the additional complexity.

## Local research

From the repository root, import checksummed 1-minute data and derive coarser candles from complete UTC buckets. Use 15-minute source archives for a smaller run. The importer permits BTC and ETH spot history from January 2018 through February 2025 and the four traded instruments from November 2026 onward. It records missing periods and stops downloads at the archive budget. All archives, fitted trial records and results stay in ignored local storage.

```powershell
uv run --locked --project apps/api python scripts/research/quant_archive.py --interval 1m
uv run --locked --project apps/api --group research python scripts/research/quant_forecasts.py --source 1m
```

The forecast output identifies the protocol, source interval and source receipts. On a GARCH optimizer failure, the runner retries once using the training returns’ standard deviation to normalize its inputs. Forecast error uses the original variance units. Report the actual coverage and out-of-sample comparison before interpreting a result. [Binance archive format](https://github.com/binance/binance-public-data)

Open **Learning** to see archive coverage, missing minutes and out-of-sample forecast results. The API reads the reports from `quant-research` under `IA_DATA_DIR`. Set `IA_QUANT_RESEARCH_DIR` when the preview uses a different data directory from the research runner. Calibration progress shows the number of independent outcomes in each fold. The return comparison includes eligible periods when either strategy abstains.
