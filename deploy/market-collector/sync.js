// Run through vercel env run -e production. Only closed market data goes to disk.
import { get, list } from "@vercel/blob";
import { gunzipSync } from "node:zlib";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { symbols, validate } from "./market.js";

const directory = process.argv[2];
if (!directory) throw new Error("Supply an output directory outside Git");
await mkdir(directory, {recursive:true});
const hours = Number(process.argv[3] ?? 48);
if (!Number.isInteger(hours) || hours < 1 || hours > 24 * 180) throw new Error("Bad time range");
const since = Date.now() - hours * 3600000;
let cursor, downloaded = 0, existing = 0;
do {
  const page = await list({prefix:"minutes/v1/", cursor, limit:1000});
  for (const blob of page.blobs) {
    if (blob.uploadedAt.getTime() < since) continue;
    if (!/^minutes\/v1\/\d{4}\.json\.gz$/.test(blob.pathname) || blob.size > 80000)
      throw new Error("Unexpected blob");
    const path = join(directory, blob.uploadedAt.getTime() + "-" + blob.pathname.split("/").at(-1));
    const cached = await readFile(path).catch(e => { if (e.code !== "ENOENT") throw e; });
    let raw = cached;
    if (!cached) {
      const result = await get(blob.url, {access:"private", useCache:false});
      if (!result?.stream) throw new Error("Missing blob");
      raw = Buffer.from(await new Response(result.stream).arrayBuffer());
    }
    const doc = JSON.parse(gunzipSync(raw,{maxOutputLength:600000}));
    const {start, endExclusive:end, capturedAt, markets} = doc;
    if (doc.version !== 1 || doc.source !== "Binance USD-M" || doc.interval !== "1m" ||
        raw.length !== blob.size || !Number.isSafeInteger(capturedAt) || capturedAt > Date.now()+60000 ||
        end !== (Math.floor(capturedAt/60000)-1)*60000 || start !== end-7200000)
      throw new Error("Invalid window");
    const counts = {};
    for (const s of symbols) {
      const rows = markets[s]?.rows ?? [];
      counts[s] = validate(rows.map(r => [...r, "0"]), start, end).length;
    }
    if (!cached) {
      await writeFile(path, raw, {flag:"wx"});
      downloaded++;
      console.log(new Date(start).toISOString(), new Date(end).toISOString(), counts);
    } else existing++;
  }
  cursor = page.cursor;
} while (cursor);
console.log({downloaded, existing});
