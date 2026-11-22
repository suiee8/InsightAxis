# Phase 5 report: order-flow data (5a) and the Elliott Wave engine (5b)

## 5a. Order flow: volume delta, CVD, order-book imbalance

**Volume delta (D4).** Taker-buy volume `bv` is now a field of every bar where the venue reports it. Delta = `2 bv - v`
(bought by takers minus sold by takers). It is never estimated from candle colour or price.
- *History:* Binance klines carry it (`takerBuyBase`). ccxt's unified OHLCV drops it, so the Binance provider calls the raw
  klines endpoint (spot and USDT-margined perpetuals). It is stored in DuckDB (`candles.bv`, NULL when unknown) and returned by
  `/api/v1/candles` as `bv` (null where the venue does not say, never zero).
- *Live:* Binance spot (browser-direct) gives it per kline (`V`) and per aggregate trade (`m`: buyer is maker). The live-bar
  assembler keeps a bar's split only while every piece of it is known: a trade without a side drops the split of that bar.
- *Where it exists:* Binance spot, complete. Binance perpetuals: history has it; live bars come through the backend relay, which
  does not carry it yet, so CVD stops at the last historical bar. Bybit, Coinbase and Yahoo: no split, shown as n/a.
- *Migration:* a DuckDB file made before this phase has no `bv` column and its coverage says "already fetched". On first open the column
  is added and Binance history is deleted once so it is fetched again with buy volume (it is a cache). Other venues are untouched.

**CVD (D5).** Running sum of volume delta, restarted at 00:00 UTC, so it does not depend on how much history is loaded. If a bar
has no split, the total is unknown from there to the end of that session and the value is null, not a partial sum.

Both are in the indicator picker (Volume group) as "Volume delta" (histogram) and "CVD (UTC session)" (line). A feed without the
split shows "n/a (no buy/sell split on this feed)" in the legend.

**Order-book imbalance (D6).** `(bid size - ask size) / (bid size + ask size)` over the best 10 levels, from Binance's
`<symbol>@depth10@100ms` stream, browser-direct, Binance spot only. It is live only: exchanges publish no past books, so the
number and its one-reading-per-second sparkline start when the page connects. The status bar says so, shows a dash when the feed
is quiet for 5 s, and "n/a" on venues with no depth feed. Bybit order books need a local book with deltas; not done.

## 5b. Elliott Wave engine (`packages/ew-engine`)

Deterministic. The engine names candidates and says why; it never picks one count as the answer. The Phase 6 agent may only explain
and choose among the candidates this engine emits.

1. **Pivots.** ATR-adaptive zigzag at three degrees: minor 2.5, intermediate 5, major 10 ATR. A swing is confirmed when price turns
   back by that many ATR from its extreme (ATR of the confirming bar). Pivots arrive late and are never revised.
2. **Enumeration.** From the latest pivots: impulses of 3, 4 and 5 waves known (waves 1-2-3, 1-2-3-4, 1-2-3-4-5) in both directions,
   and corrections A-B and A-B-C as zigzag or flat (regular or expanded). Windows end at the newest pivot, or one earlier if the count is finished.
3. **Hard rules** (a labeling that breaks one is dropped). Impulse: wave 2 stays above the start of wave 1; wave 3 ends beyond the
   end of wave 1; wave 4 does not overlap wave 1; wave 3 is not the shortest of 1, 3, 5; wave 5 moves with the trend.
   Zigzag: B retraces less than 100% of A; C ends beyond A. Flat: B retraces 90 to 138.2% of A; C ends within 10% of A of A's end or beyond.
   Diagonals and triangles are not modeled.
4. **Guideline score** (0 to 1). Weighted fuzzy fit of: wave 2 at 50-61.8%; wave 3 at 1.618-2.618 times wave 1; wave 4 at 23.6-38.2%
   of wave 3; wave 5 at 0.618-1.0 times wave 1; alternation of waves 2 and 4; wave 3 the longest; no truncation. Corrections have their own
   retracement and C/A guidelines. Evidence under 4 weight units is discounted, so a count with only two known waves cannot outrank a full one.
   Every rule result carries the number it used, so a check can be repeated by hand.
5. **Invalidation.** Each candidate has a price. A close beyond it is an event (`invalidated`); the candidate stays in its snapshot and is
   marked dead. Developing candidates list next-wave targets (Fibonacci projections).
6. **No lookahead, no repaint.** A snapshot is a pure function of confirmed pivots, made when a pivot is confirmed.

UI: three switches in the Patterns popover (Elliott minor, intermediate, major). Each draws the best live count: the wave path with
labels ((1) minor, 1 intermediate, [1] major), the invalidation line and, for a developing count, the targets. A list under the chart gives each
degree's best count, its score, the number of alternatives and the invalidation level; opening it shows the full rule table.

## Verified

- Indicators: 9 new tests (hand-computed delta, session CVD with a lost split, peek, clone, bank). Whole suite 109 pass.
- API: 6 new tests (kline parsing, storage round trip, NULL vs 0, migration that drops only Binance, API columns). The whole suite ran once:
  117 passed, 5 skipped (live-network tests), 1 failed: the existing schema test, which asserted the exact column set and now includes `bv`.
  I updated it and re-ran that one test (passes); the rest was not run again.
- Web: 14 new tests (live-bar buy volume with trades and klines, amend on a buy-volume-only change, order-book imbalance by hand, Binance payloads). Whole suite 73 pass.
- ew-engine: 36 tests. Rule tests are hand-worked (the impulse 100-110-104-125-116-130 scores 0.8139 as derived in the test), one test per hard rule
  with its own breach, partial counts, zigzag, flat and expanded flat, mirror verdicts. Engine tests: a clean five-wave advance labeled as a complete
  impulse with the exact pivot prices, invalidation event is the first close beyond the level and fires once, 4,000 random-walk bars: no lookahead
  (prefix equals the first events of the full run), mirrored market gives the same candidates.
- Browser (`scripts/e2e/phase5.mjs`, against the Docker stack, live Binance): 21/21. Volume delta and CVD in the chart equal values computed
  from the API's own copy of that session (to 1e-6 and 1e-5 relative); Bybit and Yahoo show null and n/a; order-book imbalance matches a
  second, independent connection to the same Binance stream reading by reading (46 pairs, median difference 0.0000, largest 0.026).

## Limits and decisions

- Buy volume needs Binance (history and live spot). Binance perpetuals have history only. Bybit and Coinbase offer no history of it.
- Order-book imbalance covers Binance spot only and has no history.
- Elliott Wave counts are rule-based labelings with scores, not predictions. Different degrees can disagree. Subjective calls (diagonals, triangles,
  complex corrections, channels) are out of scope for this version.
- On noisy 1-minute data the minor degree changes often; the intermediate and major degrees are more stable.