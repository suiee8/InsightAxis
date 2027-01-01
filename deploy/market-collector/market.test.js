import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { collect, symbols, validate } from "./market.js";

function candle(t) {
  return [t, "3", "4", "1", "2", "12", t+59999, "25", 8, "3", "9", "0"];
}

test("invalid market fields, unclosed and repeated candles fail validation", () => {
  for (const [index, value] of [[1, false], [2, "1"], [3, "0"], [5, ""], [6, 60000],
      [8, 0.5], [9, "13"], [10, "26"], [4, "NaN"]]) {
    const row = candle(0);
    row[index] = value;
    assert.throws(() => validate([row], 0, 60000));
  }
  for (const rows of [[candle(0),candle(0)], [candle(60000)], [candle(-60000)]]) {
    assert.throws(() => validate(rows, 0, 60000));
  }
});

async function fixture(url) {
  const query = new URL(url).searchParams;
  assert.equal(query.get("interval"), "1m");
  assert.ok(symbols.includes(query.get("symbol")));
  const start = Number(query.get("startTime"));
  const n = query.get("symbol") === "XAGUSDT" ? 119 : 120;
  return Response.json(Array.from({length:n}, (_,i)=>candle(start+i*60000)));
}

test("gaps remain missing and time slots roll over after 180 days", async () => {
  const now = 1798573990530;
  const first = await collect(now, fixture);
  assert.equal(first.summary.missing, 1);
  const doc = JSON.parse(gunzipSync(first.compressed));
  assert.equal(doc.markets.XAGUSDT.rows.length, 119);
  assert.ok(doc.endExclusive <= now - 60000);
  assert.equal(first.key, (await collect(now + 180 * 86400000, fixture)).key);
  assert.notEqual(first.key, (await collect(now+1800000, fixture)).key);
  await assert.rejects(() => collect(now, async () => Response.json([])), /No accepted data/);
});
