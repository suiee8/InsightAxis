# Local feed and paper acceptance

Start the current application using [the README](../README.md#run-locally-without-docker). Use a separate writable `IA_DATA_DIR` for an isolated paper ledger and a separate `IA_EVIDENCE_DIR` if you have a verified archive.

1. Open **Dashboard** or **Markets** and check Bitcoin, Ethereum, gold, and silver. Watch the prices change as exchange ticks arrive. Select a market card to see its detail page and follow **Open chart** to Trading.
2. On **Trading**, select BTC/USDT and 4h. Confirm that candles render and that the status badge is part of the chart. A shorter interval such as 1m makes the forming candle easier to observe. Check that **Bar replay** replaces the chart while active.
3. Click **Analyze** on BTC/USDT 4h. Confirm the result shows an engine source and timestamp. A neutral or no-trade result can be valid. A stale or gapped candle window should return an explanatory error.
4. For prospective logging, open [Forward paper observation](http://127.0.0.1:3000/evidence#forward-paper) after configuring the statistics publisher. Select **Start default paper watches** to enroll BTC and ETH spot on 4h and 1d. Check saved verdicts and outcomes in **Collection**. [Evidence setup](EVIDENCE.md)
5. If checking persistence, restart the web and API with the same storage directory. Confirm the watch schedule and saved records. Missed closes can appear as catch-up observations. Review the prospective counts separately.
6. For an outage test, inspect the source timestamp and recovery behavior when a quote feed is interrupted. A stored close may be shown while quotes are unavailable. Trading should identify an unavailable chart feed and expose a retry or status link.

Record market, timeframe, UTC timestamp, and verdict IDs where applicable. The browser smoke test covers navigation, chart mode, stored quote recovery, directional price cues, and a simulated plan save. [Verification ledger](../PROGRESS.md#verification-ledger)
