// Deterministic 100k-candle benchmark against npm run dev. No external network.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.IA_WEB_URL ?? "http://127.0.0.1:3000");
const bars = 100000;
const minute = 60000;
const end = Math.floor(Date.now() / minute) * minute;
const start = end - (bars - 1) * minute;
const close = (i) => 1000 + i / 200 + 5 * Math.sin(i / 43) + 20 * Math.sin(i / 2053);
const browser = await chromium.launch(process.env.IA_BROWSER_PATH
  ? { executablePath: process.env.IA_BROWSER_PATH }
  : { channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge" });

try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, serviceWorkers: "block" });
  await context.addInitScript(() => localStorage.setItem("ia.motion.v1", "off"));
  await context.routeWebSocket(/.*/, (ws) => {
    if (new URL(ws.url()).host === base.host) ws.connectToServer();
    else ws.close();
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base.origin) {
      if (!url.pathname.includes("turbopack-apps_web_src_lib_market_market_worker_ts")) return route.continue();
      const response = await route.fetch();
      const stub = `
        globalThis.WebSocket = class {
          static OPEN = 1;
          readyState = 1;
          constructor(url) {
            this.channel = new BroadcastChannel("benchmark-ticks");
            this.channel.onmessage = ({ data }) => {
              if (new URL(url).hostname === "stream.binance.com") this.onmessage?.({ data });
            };
            queueMicrotask(() => this.onopen?.());
          }
          send() {}
          close() { this.readyState = 3; this.channel.close(); this.onclose?.({}); }
        };
      `;
      return route.fulfill({ response, body: stub + await response.text() });
    }
    if (url.port !== "8000" || !["localhost", "127.0.0.1"].includes(url.hostname)) return route.abort();
    const headers = { "access-control-allow-origin": base.origin };
    const instrument = {
      venue: "binance", symbol: "BTC/USDT", name: "Bitcoin", market_type: "spot", asset_class: "crypto",
      delayed: false, transport: "direct", timeframes: ["1m"], price_precision: 2,
    };
    if (url.pathname === "/api/v1/instrument") return route.fulfill({ headers, json: instrument });
    if (url.pathname === "/api/v1/candles") {
      const requestEnd = Number(url.searchParams.get("end") ?? end);
      const hi = Math.min(bars - 1, Math.floor((requestEnd - start) / minute));
      const from = Math.max(0, hi - Number(url.searchParams.get("limit")) + 1);
      const samples = Array.from({ length: Math.max(0, hi - from + 1) }, (_, i) => i + from);
      const prices = samples.map(close);
      return route.fulfill({ headers, json: {
        source: "synthetic fixture", delayed: false, has_more: from > 0, stale: false, fetched_at: Date.now(), instrument,
        columns: {
          ts: samples.map((i) => start + i * minute),
          o: prices.map((p) => p - 0.3), h: prices.map((p) => p + 1), l: prices.map((p) => p - 1), c: prices,
          v: samples.map((i) => 5 + (i % 31)), is_closed: samples.map((i) => i < bars - 1),
        },
      } });
    }
    return route.fulfill({ headers, json: { server_time: Date.now(), venues: {}, quotes: {} } });
  });

  const page = await context.newPage();
  const started = Date.now();
  await page.goto(new URL(`/?bars=${bars}`, base).href, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((count) => window.__insightaxis?.bars() === count, bars, { timeout: 90000 });
  const readyMs = Date.now() - started;
  const chart = page.locator(".chart-host");
  const box = await chart.boundingBox();
  assert.ok(box);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.3;
  await page.mouse.move(cx, cy);

  async function frames(action) {
    await page.evaluate(() => {
      const samples = [];
      let previous;
      const state = { samples, frame: 0 };
      function record(now) {
        if (previous !== undefined) samples.push(now - previous);
        previous = now;
        state.frame = requestAnimationFrame(record);
      }
      window.benchmarkFrames = state;
      state.frame = requestAnimationFrame(record);
    });
    await action();
    await page.waitForTimeout(150);
    const samples = await page.evaluate(() => {
      cancelAnimationFrame(window.benchmarkFrames.frame);
      return window.benchmarkFrames.samples;
    });
    samples.sort((a, b) => a - b);
    assert.ok(samples.length > 20);
    return { n: samples.length, p95: +samples[Math.ceil(samples.length * 0.95) - 1].toFixed(1), max: +samples.at(-1).toFixed(1) };
  }

  async function pan() {
    await page.mouse.move(cx + 160, cy);
    await page.mouse.down();
    for (let i = 0; i < 72; i++) {
      await page.mouse.move(cx + 160 - (i % 36) * 9, cy);
      await page.waitForTimeout(10);
    }
    await page.mouse.up();
  }

  const near = await frames(pan);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.start");
  const zoom = await frames(async () => {
    for (let i = 0; i < 200; i++) {
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(12);
    }
  });
  const { profile } = await cdp.send("Profiler.stop");
  const fullView = await page.evaluate(() => window.__insightaxis.counters());
  assert.ok(fullView.visible >= 50000, `expected a wide zoom, saw ${fullView.visible} bars`);
  const far = await frames(pan);
  await chart.focus();
  await page.keyboard.press("Home");
  await page.waitForFunction(() => window.__insightaxis?.counters().visible < 1000);
  await page.waitForTimeout(300);
  await page.evaluate(async () => {
    window.__insightaxis.resetLatency();
    const publisher = new BroadcastChannel("benchmark-ticks");
    for (let seq = 1; seq <= 160; seq++) {
      const time = Date.now();
      publisher.postMessage(JSON.stringify({
        stream: "btcusdt@aggTrade", data: { e: "aggTrade", E: time, s: "BTCUSDT", p: String(1490 + seq / 100), q: "1", l: seq, T: time, m: false },
      }));
      await new Promise((resolve) => setTimeout(resolve, 32));
    }
    publisher.close();
  });
  const ticks = await page.evaluate(() => window.__insightaxis.tickToPixel());
  assert.ok(ticks.n >= 120, `only ${ticks.n} ticks reached the chart`);
  const times = new Map();
  const names = new Map(profile.nodes.map(({ id, callFrame }) => [id, callFrame.functionName]));
  profile.samples?.forEach((id, i) => {
    const name = names.get(id);
    if (name && name !== "(idle)") times.set(name, (times.get(name) ?? 0) + profile.timeDeltas[i]);
  });
  const hotspots = [...times].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, us]) => [name, Math.round(us / 1000)]);
  console.log(JSON.stringify({ bars, readyMs, near, zoom, far, ticks, fullView, hotspots }, null, 2));
} finally {
  await browser.close();
}
