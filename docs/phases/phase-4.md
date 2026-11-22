# Phase 4 report: structure and pattern engines

## Delivered

New package `packages/patterns` (`@insightaxis/patterns`, MIT). Six deterministic engines over **closed bars only**.
They run in the market worker with the same bars as the indicators, so history and live bars take one code path.
Nothing is emitted from the forming bar, and no event is revised after it appears.

| Engine | What it reports | Rule in one line |
| --- | --- | --- |
| Swings | Swing highs and lows, labelled HH / LH / HL / LL | Fractal: strictly above the 3 bars before, not below the 3 after; known 3 bars later. Must be at least 1 ATR from the previous swing of the other kind |
| Market structure (D1) | BOS and CHoCH | A **close** beyond the latest unbroken swing. With the trend: BOS. Against it: CHoCH and the trend flips. A broken swing is used up |
| Liquidity sweeps (D2) | Sweeps, equal highs and lows | Every swing is a pool; swings within 0.1 ATR merge into one pool (touches 2+). Sweep = wick through the level by at least 0.05 ATR and a close back inside within 3 bars; reported on that closing bar |
| Supply / demand (D3) | Zone created, tested, mitigated | Base of 1 to 3 bars (range at most 1 ATR) then an impulse of up to 3 strong bars worth at least 2 ATR. Demand zone = lowest base low to highest base body top. Tested: price re-enters and closes outside. Mitigated: close through the far edge |
| Candlestick patterns | 20 patterns | Explicit ATR-scaled rules, written out in `src/candles.ts` |
| Chart patterns | Double top/bottom, head and shoulders (and inverse), ascending, descending and symmetrical triangles | Built from the swings. **Reported only when confirmed** by a close through the neckline or boundary, with a measured-move target |

Candlestick patterns: doji, hammer, hanging man, inverted hammer, shooting star, bullish/bearish engulfing,
bullish/bearish harami, piercing line, dark cloud cover, morning star, evening star, three white soldiers,
three black crows, bullish/bearish marubozu, tweezer top/bottom, inside bar. Reversal patterns that need a
prior trend test the close over the 5 bars before the pattern (at least 1.5 ATR). Engulfing, soldiers/crows,
marubozu, doji and inside bar need no context. Inside bar is listed but not drawn (it is about 17% of all bars).

**Chart (Patterns button, all off by default).** Five switches: Market structure (swing labels, BOS/CHoCH lines),
Liquidity sweeps, Supply and demand zones, Candlestick patterns (markers), Chart patterns (boundary, breakout dot,
target for the two newest in view). Below the chart a text list shows counts per layer and the newest events, so
nothing depends on reading the overlay. The choice is saved with the other dashboard settings (store version 4).

**Data flow.** `PatternSuite.load(bars)` on every snapshot (history, older pages, indicator changes), then
`PatternSuite.next(bar)` for each newly closed bar. Events travel as a `patterns` worker message. The page keeps
them in a `PatternBook`. The one case that rebuilds is a venue correcting the last closed bar: the suite is rebuilt
from the stored bars and the page replaces its events (`reset`).

Cost: 250,000 bars take about 0.5 s in the worker (170,000 events, about 31 MB of JSON); 2,000 bars take about 40 ms.

## Verified

- `packages/patterns`: 58 tests, all pass.
  - Hand-built fixtures with expected bars worked out in the comments: swings, BOS/CHoCH/BOS sequence, wick-versus-close,
    used-up swings, sweeps (single bar, reclaim in 2 bars, breakout instead of sweep, equal highs, too-small wick),
    zones (creation bar, base edges, one zone per impulse, tested once, mitigated), 20 candlestick patterns with
    negative cases, double top/bottom, head and shoulders (flat and sloped neckline), three triangle types, expiry.
  - Mirror tests: every hand-built fixture also runs upside down and gives the mirrored events.
  - Properties on 4,000 random-walk bars: deterministic; time-ordered; each event sits on the bar where it became
    known; **no lookahead and no repaint** (events from a 400, 1,234 and 2,999 bar prefix equal the first events of the full run);
    one-by-one feeding equals batch; ids unique; an upside-down market gives exactly the mirrored events
    (2,800 events compared). That test found two real asymmetries in the first version (an outside bar judged
    differently as a high and as a low, and two chart patterns breaking on one bar sharing an id). Both are fixed.
  - Engulfing against TA-Lib 0.8.3 `CDLENGULFING`: all 4,000 bars agree (+100 / -100 exactly; its +/-80 variant, shared
    endpoint, is excluded by our strict rule). The other candlestick rules use averaging windows in TA-Lib and are not comparable.
- Browser (`scripts/e2e/phase4.mjs`, live Binance and Yahoo): see the ledger in PROGRESS.md for the result of the last run.
  It checks events from the worker, the layers changing the picture, the list, persistence, that no event disappears or
  changes id when a live bar closes, 5m and a delayed stock.

## Decisions and limits

- Our candlestick, zone and chart-pattern rules are our own definitions. TA-Lib parity exists only for engulfing.
  Thresholds are parameters (`DEFAULT_SUITE`), versioned by `PATTERNS_VERSION`.
- Chart patterns are reported only after the breakout. A forming triangle is not shown, because it would change with each new swing.
  A pattern that breaks after `maxWait` (40 bars from its last swing) or after a triangle's apex is dropped.
- On 1-minute crypto data many candlestick and structure events occur. Tuning (`minAtr`, `impulseAtr`) is a Phase 8 item; the defaults favour fewer chart patterns.
- Patterns are computed on the loaded bars. Events near the start of the loaded window can differ from a run with more history,
  because swings and ATR need warm-up; paging in older history recomputes everything.
- Not done here (by plan): volume delta, CVD and order-book imbalance (D4 to D6, Phase 5a).