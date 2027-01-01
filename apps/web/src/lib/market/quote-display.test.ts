import { expect, it } from "vitest";
import { chartQuote, displayQuote, quoteLabel } from "./quote-display";

const quote = { last: 18, change_pct: 2, ts: 45, delayed: false };
const ticker = { key: "k", last: 21, ref: 20, eventTime: 50, delayed: false, high: null, low: null, quoteVolume: null };
const snapshot = { quotes: { k: quote } };
it("uses the same freshness threshold for snapshots and streaming quotes", () => {
  const stale = { ...snapshot, fetched_at: ticker.eventTime + 30_001 };
  for (const stream of [undefined, ticker]) {
    expect(displayQuote(stale, "k", "v", stream, false, false)?.source).toBe("Last received quote");
  }
  expect(displayQuote(stale, "k", "v", undefined, true, false)?.source).toBe("Demo snapshot");
  const fresh = { ...snapshot, fetched_at: quote.ts + 30_000 };
  expect(displayQuote(fresh, "k", "v", undefined, false, false)?.source).toBe("Exchange quote");
});
it("keeps demo, stale, delayed and live observations distinct", () => {
  expect(displayQuote(snapshot, "k", "v", ticker, true, false)?.last).toBe(18);
  expect(displayQuote({ ...snapshot, errors: { v: "timeout" } }, "k", "v", ticker, false, true)?.current).toBe(true);
  expect(displayQuote(snapshot, "k", "v", { ...ticker, delayed: true }, false, false)?.source).toBe("Delayed quote");
  expect(displayQuote(snapshot, "k", "v", ticker, false, false)?.last).toBe(21);
  expect(displayQuote(undefined, "k", "v", undefined, false, true)).toBeUndefined();
});
it("ages a silent ticker even when no further snapshots arrive", () => {
  expect(displayQuote(undefined, "k", "v", ticker, false, false, ticker.eventTime + 30_001)?.current).toBe(false);
  expect(displayQuote(snapshot, "k", "v", undefined, false, false, quote.ts + 30_001)?.current).toBe(false);
});
it("keeps the headline in sync with the forming candle and recalculates its 24h change", () => {
  const current = displayQuote(snapshot, "k", "v", ticker, false, false);
  const value = chartQuote(current, 22, 62_000);
  expect(value.last).toBe(22);
  expect(value.change).toBeCloseTo(10);
  expect(quoteLabel(value)).toBe("Binance · 00:01:02 UTC");
  expect(chartQuote(displayQuote(snapshot, "k", "v", ticker, false, false, 60_000), 22, 63_000).change).toBeNull();
});
it("never uses an older ticker change on a stored close", () => {
  const data = { quotes: {}, last_closes: { k: { price: 23, ts: 60, timeframe: "4h" } } };
  expect(displayQuote(data, "k", "v", ticker, false, false)).toMatchObject({ last: 23, change: null, stored: true });
});
