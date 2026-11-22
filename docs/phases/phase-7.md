# Phase 7: verdict ledger, calibration, backtest, alerts

## What exists now

| Area | Where |
| --- | --- |
| Ledger, auto-resolution, calibration, Strong gate, provider comparison | `apps/api/.../ledger`, Collection page |
| Backtest engine (numba kernel, Polars results), walk-forward | `apps/api/.../backtest`, `/backtest` page |
| Alert rules, feed, Web Push, Telegram | `apps/api/.../alerts`, evaluator in `packages/agent/src/alerts.ts` and `apps/web/src/server/alert-loop.ts`, `/alerts` page, header link, `public/sw.js` |

## Ledger

Every saved verdict gets a ledger row. A verdict with a trade plan is `open` until the bars that close after it decide it.

- Entry is the plan's entry (the last price when the verdict was made). Only bars that **open after** the verdict count, so the bar that was forming at that moment can never decide it.
- Per bar, in this order: stop hit, first target hit, then a **close** beyond the Elliott Wave invalidation level (stored on the plan when the stop sits beyond one).
- A stop and a target in the same bar cannot be ordered from bar data. The stop is assumed and the row is flagged `ambiguous`.
- A gap through the stop fills at the open. A target fills at its price.
- No result after 48 bars: `expired`, exit at the close of the 48th. Fewer bars so far: still `open`.
- R is profit divided by the risk to the stop. A target is worth the plan's reward to risk.
- Neutral and no-trade verdicts are `no_plan`: recorded, not scored.
- Open rows are checked every 5 minutes (`IA_LEDGER_INTERVAL_S`) and on demand.

**Calibration** groups resolved rows by the rule-based confidence (low, medium, high). A group shows no rate until it has **30** resolved verdicts. Before that it says "insufficient data (n of 30 resolved)" and shows only the count. After that it shows the win rate with a 95% Wilson interval and the mean R.

**Strong** is a display tier above "high". It is locked until the ledger shows, for high-confidence verdicts: at least 100 resolved, the lower end of the win-rate interval above the medium win rate (medium needs 30 resolved), and a 95% lower bound of mean R above zero. The numbers 30 and 100 are my choice; they are constants in `ledger/stats.py`. Nothing in the app can call a verdict Strong while the gate is closed, and the verdict card says why it is locked.

**Comparison** lists each provider and model (and engine-only): verdicts, how many had a plan, calls and failed calls, answers the validator rejected, mean call time, and outcomes with the same 30-sample rule.

## Backtest

Own engine. Timing contract: a signal uses bars up to and including bar `i` and is executed at the **open of bar `i + 1`**. Each fill moves against you by the slippage and pays the fee on the notional. The account is fully invested in the signal direction, no leverage, compounding trade to trade. Positions open on the last bar are closed at its close with the same costs. A short that loses more than the account ends the run at zero.

Strategies: EMA cross, RSI mean reversion, Donchian breakout, Supertrend. Walk-forward rolls a train window and a test window. Settings are chosen on the train bars only (best Sharpe, total return or profit factor, needing at least 5 trades), then traded on the next test bars from a flat start. The reported result is the test folds chained together, which the settings never saw.

vectorbt is not installed and not used. No adapter exists, so there is nothing optional that I could not run.

## Alerts

Five kinds: price level, indicator cross (RSI level, MACD signal, EMA fast/slow), pattern on a closed bar, Elliott Wave invalidation, engine verdict change. The web server evaluates enabled rules every 30 seconds (`IA_ALERT_INTERVAL_S`) with the same TypeScript engines the chart uses, and reports a fire to the API, which stores it, turns a fire-once rule off and delivers it.

- Price alerts fire when the condition becomes true, including at the first look if it is already true, and re-arm when it turns false.
- Bar-based alerts look only at closed bars. Their first evaluation records a baseline and cannot fire.
- Wave invalidation watches the level of the best count at baseline and fires on the first close beyond it.
- Verdict change compares the engine-only verdict (no model, no live order-book sample) with its last value.
- Delivery: in the app (header count, spoken notice, Alerts page), Web Push to subscribed browsers, Telegram when `IA_TELEGRAM_BOT_TOKEN` and `IA_TELEGRAM_CHAT_ID` are set. One channel failing does not stop the others.
- Web Push is written with `cryptography` (RFC 8291 encryption, RFC 8292 VAPID). The server's VAPID key is created in the data directory. Subscription endpoints must be a known browser push service over https, because the server posts to them.
- Only the web server can report a fired alert or change a rule's state; those routes are not on the browser proxy.

## Verified in this commit (measured)

| Check | Result |
| --- | --- |
| Agent (60: 11 new alert tests, including walk-forward runs checked against independent counts) | 60 pass |
| API (96 new: ledger rules by hand, statistics, Strong gate, HTTP flow; engine fills by hand; walk-forward; push decrypted with the independent `http_ece`; Telegram token never exposed) | 277 pass, 5 skipped (network); ruff clean |
| Web unit (7 new: alert loop, proxy allow-list) | 95 pass; tsc and eslint clean; `next build` passes inside the Docker build |
| Browser Phase 7 against Docker | 40/40 |
| Browser smoke, Phase 3, 4, 5, 6 against Docker | 25/25, 32/32, 14/14, 21/21, 54/54 |

The Phase 7 browser run resolved four plans on real Binance 1m bars and matched an independent JavaScript implementation of the rules on outcome, bar, price and R. It also matched an independent JavaScript EMA-cross backtest to 1e-9 on total return and trade count (38 trades on 1500 hourly bars).

## Not verified, or limits

- **Web Push to a real browser was not delivered.** In headless Edge, `pushManager.subscribe` failed with "permission denied", so no real subscription existed. What is verified: the encrypted body decrypts with an independent library, the VAPID signature verifies, the service worker file is served, delivery counts and unsubscribe handling work against a mock push service. Whether FCM, WNS or Mozilla accept the messages is not verified.
- **Telegram** was tested against a mock only.
- Supertrend and Donchian signals are verified for no lookahead (prefix and perturbation tests) and that they trade, not against an external reference. EMA and RSI use TA-Lib. The EMA path is cross-checked end to end.
- Backtests ignore funding, spread beyond the slippage you enter, partial fills and liquidity. A past result is not a forecast.
- The ledger assumes a fill at the plan's entry price at the moment of the verdict.
- Alerts are checked only while the web server runs. A stopped stack misses crossings; bar-based rules recover on the next run only for bars still inside the fetched window.
- The browser suites write verdicts and alerts into the stack's database. Phase 7's run deletes the rows it seeded. After the final run I cleared all verdicts, ledger rows and alert events from this dev stack so test data does not count towards calibration.
