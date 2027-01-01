import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replay, routes, saveJson } from "./export-data.mjs";

test("exports validate structured responses and remove unexpected fields", () => {
  const quotes = { quotes: {}, errors: {}, last_closes: {}, fetched_at: 1 };
  assert.deepEqual(routes.quotes.parse({ ...quotes, extra: "discard" }), quotes);
  assert.throws(() => routes.quotes.parse({ ...quotes, errors: { constructor: "unexpected" } }));
  assert.throws(() => routes.candles.parse({ columns: { ts: [1] } }));
  const segment = { trades: 2, decisions: { long: 1, short: 1 } };
  const result = { id: "run", bars: 4, decisions: 2, decide_ms: 10, higher: [],
    summary: { engine: { fingerprint: "revision" }, first: 1, last: 4, split_at: 3, in: segment, out: segment } };
  assert.deepEqual(replay.parse(result), result);
  assert.throws(() => replay.parse({ ...result, decide_ms: Infinity }));
});

test("saveJson writes only JSON and enforces the snapshot size limit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ia-export-"));
  try {
    const file = join(dir, "out.json");
    await saveJson(file, { ok: true });
    await assert.rejects(saveJson(file, "x".repeat(8_000_000)), /8 MB/);
    await assert.rejects(saveJson(join(dir, "out.js"), {}), /JSON/);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { ok: true });
  } finally {
    await rm(dir, { recursive: true });
  }
});
