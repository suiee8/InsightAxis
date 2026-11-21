// End-to-end smoke check against a running stack (API on :8000, web on :3000), using the
// locally installed Microsoft Edge (or Chrome) through playwright-core. No browser download.
//
//   node scripts/e2e/smoke.mjs            # writes screenshots + metrics to artifacts/e2e
//   IA_BROWSER=chrome node scripts/e2e/smoke.mjs
//
// Verifies: live bars render, live prices come from the exchange WebSocket (not the API),
// tick-to-pixel latency, pan frame times, Motion toggle, Atlas 3D stage, mobile layout.

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
const OUT = path.resolve("artifacts/e2e");
const SAMPLE_MS = Number(process.env.IA_SAMPLE_MS ?? 20000);
fs.mkdirSync(OUT, { recursive: true });

const channel = process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge";
const browser = await chromium.launch({ channel, headless: true });
const report = { base: BASE, browser: channel, checks: [], metrics: {} };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => requests.push(r.url()));
  return { ctx, page, errors, requests };
}

try {
  // ---- Dashboard, desktop ------------------------------------------------------------------
  const d = await newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await d.page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await d.page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 45000 });
  const t0 = Date.now();
  await d.page.waitForFunction(() => (window.__insightaxis?.tickToPixel().n ?? 0) > 20, null, { timeout: 45000 });
  await d.page.waitForTimeout(Math.max(0, SAMPLE_MS - (Date.now() - t0)));
  const live = await d.page.evaluate(() => ({
    ttp: window.__insightaxis.tickToPixel(),
    bars: window.__insightaxis.bars(),
    feed: window.__insightaxis.feed(),
    title: document.title,
    wordmark: document.querySelector(".wordmark span")?.textContent,
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content"),
    bodyText: document.body.innerText,
  }));
  report.metrics.dashboard = { ttp: live.ttp, bars: live.bars, feed: live.feed };
  check("history loaded from API", d.requests.some((u) => u.startsWith(`${API}/api/v1/candles`)), `${live.bars} bars`);
  check("live feed is browser-direct to Binance", live.feed?.transport === "direct" && String(live.feed?.url).includes("binance"), String(live.feed?.url));
  check("live feed state is live", live.feed?.state === "live", live.feed?.state);
  check("no backend WebSocket relay in use", !d.requests.some((u) => u.startsWith(API.replace("http", "ws"))));
  check("tick-to-pixel p95 < 100 ms", live.ttp.p95 !== null && live.ttp.p95 < 100, `p50 ${live.ttp.p50?.toFixed(1)} ms, p95 ${live.ttp.p95?.toFixed(1)} ms, max ${live.ttp.max?.toFixed(1)} ms, n=${live.ttp.n}`);
  check("branding: title and wordmark", /InsightAxis/.test(live.title) && live.wordmark === "INSIGHTAXIS", `${live.title} / ${live.wordmark}`);
  check('the word "Facet" does not appear in the UI', !/facet/i.test(live.bodyText) && !/facet/i.test(live.title));
  check("theme-color #000000 and viewport-fit=cover", live.theme === "#000000" && /viewport-fit=cover/.test(live.viewport ?? ""), `${live.theme} | ${live.viewport}`);
  await d.page.screenshot({ path: path.join(OUT, "dashboard-desktop.png") });

  // Pan the chart with the mouse and record frame intervals.
  const box = await d.page.locator(".chart-host").boundingBox();
  await d.page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const loop = (t) => {
      window.__frames.push(t - last);
      last = t;
      if (window.__frames.length < 100000) window.__raf = requestAnimationFrame(loop);
    };
    window.__raf = requestAnimationFrame(loop);
  });
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.3;
  await d.page.mouse.move(cx, cy);
  await d.page.mouse.down();
  for (let i = 0; i < 120; i++) await d.page.mouse.move(cx - 300 + ((i * 7) % 600), cy, { steps: 1 });
  await d.page.mouse.up();
  for (let i = 0; i < 12; i++) await d.page.mouse.wheel(0, i % 2 ? 240 : -240);
  const frames = await d.page.evaluate(() => {
    cancelAnimationFrame(window.__raf);
    return window.__frames.slice(5);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const p = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const avg = frames.reduce((s, x) => s + x, 0) / frames.length;
  report.metrics.pan = { frames: frames.length, avgFrameMs: avg, p95FrameMs: p(0.95), maxFrameMs: sorted.at(-1), fps: 1000 / avg };
  check("pan/zoom with ~1000 bars holds ~60 fps", 1000 / avg >= 55 && p(0.95) < 25, `avg ${(1000 / avg).toFixed(1)} fps, p95 frame ${p(0.95).toFixed(1)} ms`);

  // Classic colors and Heikin-Ashi style switch.
  await d.page.getByRole("button", { name: "Classic" }).click();
  await d.page.getByRole("button", { name: "Heikin-Ashi" }).click();
  await d.page.waitForTimeout(800);
  await d.page.screenshot({ path: path.join(OUT, "dashboard-classic-ha.png") });
  await d.page.getByRole("button", { name: "Mono" }).click();
  await d.page.getByRole("button", { name: "Candles" }).click();

  // Motion toggle.
  const before = await d.page.evaluate(() => document.documentElement.classList.contains("motion-off"));
  await d.page.locator("button.motion-switch").click();
  const after = await d.page.evaluate(() => ({
    off: document.documentElement.classList.contains("motion-off"),
    pressed: document.querySelector("button.motion-switch")?.getAttribute("aria-pressed"),
    stored: localStorage.getItem("ia.motion.v1"),
  }));
  check("Motion toggle switches instantly and persists", before === false && after.off && after.pressed === "false" && after.stored === "off", JSON.stringify(after));
  await d.page.screenshot({ path: path.join(OUT, "dashboard-motion-off.png") });
  check("no console errors on dashboard", d.errors.length === 0, d.errors.slice(0, 3).join(" | "));
  const keyStorage = await d.page.evaluate(() => Object.keys(localStorage));
  check("browser storage holds only UI preferences", keyStorage.every((k) => k.startsWith("ia.")), keyStorage.join(","));
  await d.ctx.close();

  // ---- Atlas with motion on: the R3F crystal must replace the poster -----------------------
  const a = await newPage({ viewport: { width: 1440, height: 900 } });
  await a.page.goto(`${BASE}/atlas/crypto`, { waitUntil: "domcontentloaded" });
  await a.page.waitForTimeout(3500);
  const stage = await a.page.evaluate(() => ({
    canvases: document.querySelectorAll(".space-window canvas").length,
    ready: Boolean(document.querySelector(".crystal-canvas.ready canvas")),
    posterHidden: Boolean(document.querySelector(".poster.replaced")),
  }));
  check("Atlas 3D crystal renders via WebGL (R3F)", stage.ready && stage.posterHidden, JSON.stringify(stage));
  await a.page.screenshot({ path: path.join(OUT, "atlas-crypto.png") });
  await a.page.locator("button.motion-switch").click();
  await a.page.waitForTimeout(500);
  const off = await a.page.evaluate(() => ({
    webgl: document.querySelectorAll(".crystal-canvas canvas").length,
    poster: Boolean(document.querySelector(".poster:not(.replaced)")),
  }));
  check("Motion off releases the WebGL canvas and shows the poster", off.webgl === 0 && off.poster, JSON.stringify(off));
  await a.page.goto(`${BASE}/atlas`, { waitUntil: "domcontentloaded" });
  await a.page.waitForTimeout(1200);
  await a.page.screenshot({ path: path.join(OUT, "atlas.png"), fullPage: true });
  await a.page.goto(`${BASE}/collection`, { waitUntil: "domcontentloaded" });
  await a.page.waitForTimeout(800);
  await a.page.screenshot({ path: path.join(OUT, "collection.png"), fullPage: true });
  check("no console errors on atlas/collection", a.errors.length === 0, a.errors.slice(0, 3).join(" | "));
  await a.ctx.close();

  // ---- Mobile ---------------------------------------------------------------------------------
  const m = await newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await m.page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await m.page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 45000 });
  await m.page.waitForTimeout(2500);
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const chartBox = await m.page.locator(".chart-host").boundingBox();
  check("mobile: no horizontal overflow, chart usable", overflow <= 0 && chartBox && chartBox.height >= 300, `overflow ${overflow}px, chart ${Math.round(chartBox?.width)}x${Math.round(chartBox?.height)}`);
  await m.page.screenshot({ path: path.join(OUT, "dashboard-mobile.png"), fullPage: true });
  await m.ctx.close();
} catch (e) {
  check("smoke run completed", false, String(e?.stack ?? e));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const failed = report.checks.filter((c) => !c.ok).length;
  console.log(`\n${report.checks.length - failed}/${report.checks.length} checks passed. Report: ${path.join(OUT, "report.json")}`);
  process.exitCode = failed ? 1 : 0;
}
