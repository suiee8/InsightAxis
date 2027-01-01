import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";

export const symbols = ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"];
const minute = 60_000;
const count = 120;

function number(value) {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value) ||
      value.length > 40 || !Number.isFinite(Number(value))) throw new Error("Invalid decimal");
  return Number(value);
}

export function validate(rows, start, end) {
  if (!Array.isArray(rows) || rows.length > count) throw new Error("Bad response");
  let previous = start - minute;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 12) throw new Error("Unexpected candle format");
    const [time, open, high, low, close, volume, last, quote, trades, buy, buyQuote] = row;
    const [o, h, l, c, v, q, b, bq] = [open, high, low, close, volume, quote, buy, buyQuote].map(number);
    if (!Number.isSafeInteger(time) || time % minute || time <= previous || time >= end ||
        last !== time + minute - 1 || !Number.isSafeInteger(trades) || trades < 0 ||
        !(l > 0 && l <= Math.min(o,c) && h >= Math.max(o,c) && b <= v && bq <= q)) {
      throw new Error("Invalid minute candle");
    }
    previous = time;
  }
  return rows.map(row => row.slice(0, 11));
}

async function read(symbol, start, end, request) {
  const query = new URLSearchParams({ symbol, interval: "1m", startTime: start, endTime: end - 1, limit: count });
  const response = await request("https://fapi.binance.com/fapi/v1/klines?" + query,
    { redirect: "error", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const raw = await response.text();
  if (raw.length > 131072) throw new Error("Response too large");
  const rows = validate(JSON.parse(raw), start, end);
  return { rows, sha256: createHash("sha256").update(raw).digest("hex") };
}

export async function collect(now, request = fetch) {
  // Leave a minute for the exchange to finalize each close.
  const end = (Math.floor(now / minute) - 1) * minute;
  const start = end - count * minute;
  const markets = {};
  const summary = { start, end, counts: {}, missing: 0 };
  await Promise.all(symbols.map(async symbol => {
    try {
      markets[symbol] = await read(symbol, start, end, request);
    } catch (error) {
      console.error(symbol, error.message);
    }
    const n = markets[symbol]?.rows.length ?? 0;
    summary.counts[symbol] = n;
    summary.missing += count - n;
  }));
  if (summary.missing === symbols.length * count) throw new Error("No accepted data");
  // At most 8,640 private objects, each capped at 80,000 bytes.
  const slot = Math.floor(now / (30 * minute)) % (180 * 48);
  const key = "minutes/v1/" + String(slot).padStart(4, "0") + ".json.gz";
  const compressed = gzipSync(JSON.stringify({
    version: 1, source: "Binance USD-M", interval: "1m", capturedAt: now,
    start, endExclusive: end, markets
  }));
  if (compressed.length > 80000) throw new Error("Snapshot size limit");
  return { key, compressed, summary };
}
