// Validate exchange and replay responses before creating local JSON artifacts.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";

const text = z.string().max(256);
const count = z.int().nonnegative();
const key = text.refine(k => !["__proto__", "constructor", "prototype"].includes(k));
const timeframe = z.enum(["1m","3m","5m","15m","30m","1h","2h","4h","6h","12h","1d"]);
const instrument = z.object({
  venue: text, symbol: text, name: text, asset_class: text, market_type: text, base: text, quote: text,
  exchange: text, delayed: z.boolean(), transport: z.enum(["direct","relay","poll"]),
  timeframes: z.array(timeframe).max(12), price_precision: z.int().nullish(),
  currency: text.nullish(), timezone: text.nullish(), session: z.array(text).nullish(),
});
const numeric = z.array(z.number()).max(500);
export const routes = {
  instrument,
  quotes: z.object({
    quotes: z.record(key, z.object({
      venue: text, symbol: text, ts: count, delayed: z.boolean(), last: z.number(),
      ref: z.number().nullable(), high: z.number().nullable(), low: z.number().nullable(),
      volume_quote: z.number().nullable(), change_pct: z.number().nullable(),
    })),
    last_closes: z.record(key, z.object({ price: z.number(), ts: count, timeframe })),
    errors: z.record(key, text), fetched_at: count,
  }),
  candles: z.object({
    symbol: text, venue: text, timeframe, source: z.literal("ccxt:binance"), stale: z.literal(false),
    delayed: z.boolean(), has_more: z.boolean(), fetched_at: count, count: z.int().min(1).max(500),
    instrument, format: z.literal("columns"), verdict_block: text.nullish(), receipt_sha256: text.nullish(),
    columns: z.object({
      ts: z.array(count).max(500), o: numeric, h: numeric, l: numeric, c: numeric, v: numeric,
      bv: z.array(z.number().nullable()).max(500).nullish(), is_closed: z.array(z.boolean()).max(500),
    }),
  }).refine(r => Object.values(r.columns).every(col => col == null || col.length === r.count)
    && r.symbol === r.instrument.symbol && r.venue === r.instrument.venue, "Inconsistent candle series"),
};

// Preserve nested metric groups, but reject arbitrary objects, unsafe keys and non-finite values.
const metric = z.lazy(() => z.union([z.number(), z.boolean(), text, z.null(),
  z.array(metric).max(10000), z.record(key, metric)]));
const segment = z.object({ trades: count, decisions: z.record(key, metric) }).catchall(metric);
export const replay = z.object({
  id: z.union([text, count]), bars: count, decisions: count, decide_ms: z.number().nonnegative(),
  higher: z.array(z.object({ timeframe, bars: count, first: count.nullable(), receipt_sha256: text.nullish() })).max(12),
  summary: z.object({ first: count, last: count, split_at: count, in: segment, out: segment,
    engine: z.object({ fingerprint: text }).catchall(metric) }).catchall(metric),
});

export async function saveJson(file, data, pretty = false) {
  if (!file.endsWith(".json")) throw Error("Expected a JSON output file");
  const bytes = JSON.stringify(data, null, pretty ? 2 : 0);
  if (Buffer.byteLength(bytes) > 8_000_000) throw Error("Export exceeds 8 MB");
  const tmp = file + "." + randomUUID() + ".tmp";
  // Only write to the exclusively created descriptor. Atomically publish after
  // flushing, without opening or following a pre-existing destination.
  const handle = await open(tmp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp);
    throw error;
  }
  return bytes;
}
