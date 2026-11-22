// 100k-candle benchmark on real data: loads BTC/USDT 1m with ?bars=N (history is paged from
// the API, which caches it in DuckDB), then measures pan/zoom frame times and live tick-to-pixel.
//   node scripts/e2e/bench.mjs [bars]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const N = Number(process.argv[2] ?? 100_000);
const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = path.resolve("artifacts/e2e");
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
await ctx.addInitScript(() => {
  localStorage.setItem(
    "ia.dashboard.v1",
    JSON.stringify({ state: { selected: { venue: "binance", symbol: "BTC/USDT", name: "Bitcoin", assetClass: "crypto", marketType: "spot" }, tf: "1m", style: "candles", colorMode: "mono" }, version: 2 }),
  );
  localStorage.setItem("ia.motion.v1", "off");
});
const page = await ctx.newPage();
const t0 = Date.now();
await page.goto(`${BASE}/?bars=${N}`, { waitUntil: "domcontentloaded" });
for (let i = 0; i < 600; i++) {
  const b = await page.evaluate(() => window.__insightaxis?.bars() ?? 0);
  if (b >= N * 0.98) break;
  await page.waitForTimeout(1000);
}
const loadS = (Date.now() - t0) / 1000;
const step = (s) => console.error(`[bench] ${((Date.now() - t0) / 1000).toFixed(1)} s: ${s}`);
step("history loaded");
const bars = await page.evaluate(() => window.__insightaxis.bars());

async function frames(fn) {
  await page.evaluate(() => {
    window.__f = [];
    let last = performance.now();
    const loop = (t) => {
      window.__f.push(t - last);
      last = t;
      window.__r = requestAnimationFrame(loop);
    };
    window.__r = requestAnimationFrame(loop);
  });
  await fn();
  const f = await page.evaluate(() => {
    cancelAnimationFrame(window.__r);
    return window.__f.slice(3);
  });
  const s = [...f].sort((a, b) => a - b);
  const avg = f.reduce((a, b) => a + b, 0) / f.length;
  return { fps: +(1000 / avg).toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s.at(-1).toFixed(1), frames: f.length };
}

const box = await page.locator(".chart-host").boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height * 0.3;
await page.mouse.move(cx, cy);

// Zoomed in (default ~180 bars visible): drag pan.
const panNear = await frames(async () => {
  await page.mouse.down();
  for (let i = 0; i < 150; i++) await page.mouse.move(cx - 300 + ((i * 9) % 600), cy);
  await page.mouse.up();
});
step(`pan near: ${JSON.stringify(panNear)}`);
// Zoom all the way out so the whole 100k series is on screen, then pan and zoom there.
const zoomOut = await frames(async () => {
  for (let i = 0; i < 160; i++) await page.mouse.wheel(0, 600);
});
const visible = await page.evaluate(() => window.__insightaxis.counters());
step(`zoom out: ${JSON.stringify(zoomOut)} counters ${JSON.stringify(visible)}`);
await page.waitForTimeout(500);
const panFar = await frames(async () => {
  await page.mouse.down();
  for (let i = 0; i < 150; i++) await page.mouse.move(cx - 300 + ((i * 9) % 600), cy);
  await page.mouse.up();
});
step(`pan far: ${JSON.stringify(panFar)}`);
await page.screenshot({ path: path.join(OUT, `bench-${N}.png`) });
// Back to the live edge (Home), waiting out any older-history page still loading.
for (let k = 0; k < 5; k++) {
  await page.locator(".chart-host").focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(1500);
  const v = await page.evaluate(() => window.__insightaxis.counters());
  if (v.visible < 1000) break;
}
await page.evaluate(() => window.__insightaxis.resetLatency());
step(`after Home: ${JSON.stringify(await page.evaluate(() => window.__insightaxis.counters()))}`);
await page.waitForTimeout(20_000);
const ttp = await page.evaluate(() => window.__insightaxis.tickToPixel());
step(`end: ${JSON.stringify(await page.evaluate(() => window.__insightaxis.counters()))}`);
const heap = await page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null));

const result = { requested: N, bars, loadSeconds: loadS, panNear, zoomOut, panFar, tickToPixel: ttp, heapMB: heap };
console.log(JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(OUT, `bench-${N}.json`), JSON.stringify(result, null, 2));
await browser.close();
