// KLineChart evaluation (Phase 3): load 100k synthetic candles, measure first draw and pan frame times,
// and create each built-in overlay. klinecharts is NOT a dependency of the app; install it elsewhere:
//
//   mkdir %TEMP%\kline-eval && cd %TEMP%\kline-eval && npm i klinecharts@10.1.1
//   set KLINE_DIR=%TEMP%\kline-eval && node scripts/eval/klinechart-bench.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const dir = process.env.KLINE_DIR;
if (!dir) throw new Error("Set KLINE_DIR to the folder where klinecharts is installed");
const lib = path.join(dir, "node_modules/klinecharts/dist/umd/klinecharts.min.js");
const N = Number(process.env.N ?? 100_000);
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.setContent('<div id="c" style="width:1300px;height:700px"></div>');
await page.addScriptTag({ path: lib });

const result = await page.evaluate(async (n) => {
  const out = {};
  const data = [];
  let p = 60000;
  let t = Date.UTC(2020, 0, 1);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o * (1 + (rnd() - 0.5) * 0.004);
    data.push({ timestamp: t, open: o, high: Math.max(o, c) * 1.001, low: Math.min(o, c) * 0.999, close: c, volume: 1 + rnd() * 100 });
    p = c;
    t += 60_000;
  }
  const kc = window.klinecharts;
  out.version = kc.version?.() ?? "unknown";
  const chart = kc.init("c");
  out.methods = Object.getOwnPropertyNames(Object.getPrototypeOf(chart)).filter((m) => /^(set|create|scroll|zoom|get|override|remove|resize)/.test(m)).join(" ");
  const t0 = performance.now();
  // v10 pulls data through a loader: the first "init" request is answered with all candles.
  chart.setDataLoader({ getBars: ({ type, callback }) => callback(type === "init" ? data : [], false) });
  chart.setSymbol({ ticker: "SYN", pricePrecision: 2, volumePrecision: 2 });
  chart.setPeriod({ type: "minute", span: 1 });
  await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  out.firstDrawMs = Math.round(performance.now() - t0);
  chart.createIndicator("MA", false, { id: "candle_pane" });
  chart.createIndicator("RSI");
  chart.createIndicator("MACD");
  await new Promise((r) => requestAnimationFrame(r));

  // Pan by scrolling programmatically for 3 s and record frame deltas.
  const deltas = [];
  let last = performance.now();
  const end = last + 3000;
  await new Promise((resolve) => {
    const step = () => {
      const now = performance.now();
      deltas.push(now - last);
      last = now;
      chart.scrollByDistance(-18);
      if (now < end) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  deltas.shift();
  deltas.sort((a, b) => a - b);
  out.pan = { frames: deltas.length, avgMs: +(deltas.reduce((s, x) => s + x, 0) / deltas.length).toFixed(1), p95Ms: +deltas[Math.floor(deltas.length * 0.95)].toFixed(1), maxMs: +deltas.at(-1).toFixed(1) };

  // Zoom out to show most of the series.
  const z0 = performance.now();
  for (let i = 0; i < 30; i++) chart.zoomAtCoordinate(0.8, { x: 650, y: 300 });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  out.zoomOutMs = Math.round(performance.now() - z0);
  out.visibleRange = chart.getVisibleRange?.();

  // Overlays.
  const names = ["segment", "rayLine", "straightLine", "horizontalSegment", "horizontalRayLine", "horizontalStraightLine", "verticalSegment", "verticalRayLine", "verticalStraightLine", "parallelStraightLine", "priceChannelLine", "priceLine", "fibonacciLine", "simpleAnnotation", "simpleTag", "fibonacciExtension", "measure", "position", "longPosition", "rect", "circle", "polygon", "arrow"];
  out.overlays = {};
  for (const name of names) {
    try {
      const id = chart.createOverlay({ name, points: [{ timestamp: data[n - 100].timestamp, value: data[n - 100].close }, { timestamp: data[n - 50].timestamp, value: data[n - 50].close }, { timestamp: data[n - 20].timestamp, value: data[n - 20].close }] });
      out.overlays[name] = id ? "built-in" : "missing";
    } catch (e) {
      out.overlays[name] = `error: ${String(e).slice(0, 60)}`;
    }
  }
  out.heapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null;
  return out;
}, N);

result.errors = errors.slice(0, 3);
console.log(JSON.stringify(result, null, 2));
fs.mkdirSync("artifacts/eval", { recursive: true });
fs.writeFileSync("artifacts/eval/klinechart.json", JSON.stringify(result, null, 2));
await browser.close();
