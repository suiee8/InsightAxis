// Standalone tick-to-pixel latency run (Phase 8, item P8-1).
//   node scripts/e2e/latency.mjs
//
// Run it with NOTHING else going on: no other browser job, no builds, no test suites. It records the conditions
// next to the numbers (other browser processes, container CPU), and refuses to call the result a measurement
// with fewer than 300 samples.
//
// Tick-to-pixel is measured inside the page (window.__insightaxis.tickToPixel()): the time from a trade tick
// being received by the worker to the frame that draws it being presented, for Binance BTC/USDT on 1m.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const MIN_N = 300;
const OUT = path.resolve("artifacts/e2e");
fs.mkdirSync(OUT, { recursive: true });

function otherBrowsers() {
  try {
    const out = process.platform === "win32" ? execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8" }) : execFileSync("ps", ["-A", "-o", "comm"], { encoding: "utf8" });
    return out.split("\n").filter((l) => /msedge|chrome|firefox/i.test(l)).length;
  } catch {
    return -1;
  }
}
function dockerCpu() {
  try {
    return execFileSync("docker", ["stats", "--no-stream", "--format", "{{.Name}} {{.CPUPerc}}"], { encoding: "utf8" }).trim().split("\n").join("; ");
  } catch {
    return "unknown";
  }
}

const conditions = {
  when: new Date().toISOString(),
  machine: `${os.cpus()[0]?.model ?? "cpu"} x${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GB`,
  loadAvgOrNote: process.platform === "win32" ? "n/a on Windows" : os.loadavg().map((x) => x.toFixed(2)).join(" "),
  browserProcessesBeforeStart: otherBrowsers(),
  containerCpuBeforeStart: dockerCpu(),
};
console.log("conditions before start:", JSON.stringify(conditions));

const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
await page.evaluate(() => localStorage.removeItem("ia.dashboard.v1"));
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
await page.waitForFunction(() => (window.__insightaxis.loaded() ?? "").startsWith("binance:BTC/USDT:"), null, { timeout: 90000 });
// Let the first frames and the worker warm up, then discard what was measured so far.
await page.waitForTimeout(8000);
const t0 = Date.now();
let last = { n: 0 };
while (Date.now() - t0 < 6 * 60_000) {
  last = await page.evaluate(() => window.__insightaxis.tickToPixel());
  if (last.n >= MIN_N + 100) break;
  await new Promise((r) => setTimeout(r, 2000));
}
const cpuDuring = dockerCpu();
const feed = await page.evaluate(() => window.__insightaxis.feed());
await browser.close();

const ok = last.n >= MIN_N;
const result = { ...conditions, containerCpuAtEnd: cpuDuring, samples: last.n, p50_ms: last.p50, p95_ms: last.p95, p99_ms: last.p99 ?? null, seconds: Math.round((Date.now() - t0) / 1000), feed: feed.binance, enoughSamples: ok, p95Under100: ok && last.p95 < 100 };
fs.writeFileSync(path.join(OUT, "latency.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
console.log(ok ? (result.p95Under100 ? `PASS  tick-to-pixel p95 ${last.p95.toFixed(1)} ms (p50 ${last.p50.toFixed(1)} ms, n=${last.n})` : `FAIL  tick-to-pixel p95 ${last.p95.toFixed(1)} ms is not under 100 ms (n=${last.n})`) : `FAIL  only ${last.n} samples; need ${MIN_N}`);
process.exit(result.p95Under100 ? 0 : 1);
