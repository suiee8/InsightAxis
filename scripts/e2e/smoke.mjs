// End-to-end smoke check against a running stack (API on :8000, web on :3000), using the
// locally installed Microsoft Edge (or Chrome) through playwright-core. No browser download.
//
//   node scripts/e2e/smoke.mjs            # writes screenshots + report.json to artifacts/e2e
//   IA_BROWSER=chrome node scripts/e2e/smoke.mjs
//
// Phase 1: live bars, browser-direct feed, tick-to-pixel, pan frame times, Motion, Atlas 3D, mobile.
// Phase 2: Bybit direct, Coinbase relay, Yahoo delayed poll, symbol search, paging back,
//          offline -> reconnect -> backfill, clock sync, heatmap.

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
  page.on("websocket", (ws) => requests.push(ws.url()));
  return { ctx, page, errors, requests };
}

const streamState = (page) => page.evaluate(() => window.__insightaxis?.stream());
async function waitStream(page, pred, timeout = 60000) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < timeout) {
    s = await streamState(page);
    if (s && pred(s)) return s;
    await page.waitForTimeout(500);
  }
  return s;
}
async function selectWatch(page, venue, symbol) {
  await page.locator(`.wl-item[data-venue="${venue}"][data-symbol="${symbol}"]`).click();
  const key = (tf) => `${venue}:${symbol}:${tf}`;
  // Wait until that stream's history is on the chart (not just the header).
  await page.waitForFunction((prefix) => (window.__insightaxis?.loaded() ?? "").startsWith(prefix), `${venue}:${symbol}:`, { timeout: 90000 }).catch(() => {});
  return key;
}

try {
  // ---- Dashboard, desktop: Binance direct ----------------------------------------------------
  const d = await newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await d.page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await d.page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 60000 });
  const t0 = Date.now();
  await d.page.waitForFunction(() => (window.__insightaxis?.tickToPixel().n ?? 0) > 15, null, { timeout: 60000 }).catch(() => {});
  await d.page.waitForTimeout(Math.max(0, SAMPLE_MS - (Date.now() - t0)));
  const live = await d.page.evaluate(() => ({
    ttp: window.__insightaxis.tickToPixel(),
    bars: window.__insightaxis.bars(),
    feeds: window.__insightaxis.feed(),
    stream: window.__insightaxis.stream(),
    title: document.title,
    wordmark: document.querySelector(".wordmark span")?.textContent,
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content"),
    bodyText: document.body.innerText,
  }));
  report.metrics.binance = { ttp: live.ttp, bars: live.bars, feed: live.feeds.binance };
  check("history loaded from API", d.requests.some((u) => u.startsWith(`${API}/api/v1/candles`)), `${live.bars} bars`);
  check("Binance spot is browser-direct and live", live.stream?.transport === "direct" && live.feeds.binance?.state === "live", `${live.feeds.binance?.url}`);
  check("tick-to-pixel p95 < 100 ms (Binance direct)", live.ttp.p95 !== null && live.ttp.p95 < 100, `p50 ${live.ttp.p50?.toFixed(1)} ms, p95 ${live.ttp.p95?.toFixed(1)} ms, n=${live.ttp.n}`);
  check("branding: title and wordmark", /InsightAxis/.test(live.title) && live.wordmark === "INSIGHTAXIS", `${live.title}`);
  check('the word "Facet" does not appear in the UI', !/facet/i.test(live.bodyText) && !/facet/i.test(live.title));
  check("theme-color #000000 and viewport-fit=cover", live.theme === "#000000" && /viewport-fit=cover/.test(live.viewport ?? ""));
  await d.page.screenshot({ path: path.join(OUT, "dashboard-desktop.png") });

  await d.page.waitForFunction(() => Object.keys(window.__insightaxis.clock()?.venueOffsetMs ?? {}).length >= 2, null, { timeout: 30000 }).catch(() => {});
  const clock = await d.page.evaluate(() => window.__insightaxis.clock());
  report.metrics.clock = clock;
  check("browser knows its clock offset to each exchange", Object.keys(clock?.venueOffsetMs ?? {}).length >= 2, JSON.stringify(Object.fromEntries(Object.entries(clock?.venueOffsetMs ?? {}).map(([k, v]) => [k, Math.round(v)]))));

  // Pan the chart and record frame intervals.
  const panFps = async (page) => {
    const box = await page.locator(".chart-host").boundingBox();
    await page.evaluate(() => {
      window.__frames = [];
      let last = performance.now();
      const loop = (t) => {
        window.__frames.push(t - last);
        last = t;
        window.__raf = requestAnimationFrame(loop);
      };
      window.__raf = requestAnimationFrame(loop);
    });
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height * 0.3;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 0; i < 120; i++) await page.mouse.move(cx - 300 + ((i * 7) % 600), cy, { steps: 1 });
    await page.mouse.up();
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, i % 2 ? 240 : -240);
    const frames = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf);
      return window.__frames.slice(5);
    });
    const sorted = [...frames].sort((a, b) => a - b);
    const avg = frames.reduce((s, x) => s + x, 0) / frames.length;
    return { fps: 1000 / avg, p95: sorted[Math.floor(0.95 * sorted.length)], n: frames.length };
  };
  const pan = await panFps(d.page);
  report.metrics.pan = pan;
  check("pan/zoom holds ~60 fps", pan.fps >= 55 && pan.p95 < 25, `avg ${pan.fps.toFixed(1)} fps, p95 frame ${pan.p95.toFixed(1)} ms, ${live.bars} bars`);

  // ---- paging back --------------------------------------------------------------------------
  const before = await d.page.evaluate(() => window.__insightaxis.bars());
  await d.page.evaluate(() => window.__insightaxis.loadOlder());
  await d.page.waitForFunction((n) => window.__insightaxis.bars() > n, before, { timeout: 60000 }).catch(() => {});
  const after = await d.page.evaluate(() => window.__insightaxis.bars());
  check("scroll-back paging loads older history", after >= before + 4000, `${before} -> ${after} bars`);

  // ---- offline -> reconnect -> backfill -----------------------------------------------------
  await d.ctx.setOffline(true);
  await d.page.waitForTimeout(30000); // longer than the 25 s silence watchdog
  const offline = await d.page.evaluate(() => window.__insightaxis.feed().binance);
  await d.ctx.setOffline(false);
  const recovered = await waitStream(d.page, (s) => s.state === "live" && /Backfilled/.test(s.detail), 60000);
  const feedAfter = await d.page.evaluate(() => window.__insightaxis.feed().binance);
  check(
    "network drop: feed reconnects and backfills missed bars",
    feedAfter?.reconnects >= 1 && feedAfter?.state === "live" && recovered?.state === "live" && /Backfilled/.test(recovered?.detail ?? ""),
    `offline state=${offline?.state}; after: reconnects=${feedAfter?.reconnects}, stream="${recovered?.detail}"`,
  );

  // ---- Bybit perp: browser-direct -------------------------------------------------------------
  await selectWatch(d.page, "bybit", "BTC/USDT:USDT");
  const bybit = await waitStream(d.page, (s) => s.key.startsWith("bybit:") && s.state === "live" && s.lastUpdateAt, 60000);
  await d.page.waitForTimeout(5000);
  const bybitFeed = await d.page.evaluate(() => window.__insightaxis.feed()["bybit-linear"]);
  check("Bybit perpetual streams browser-direct", bybit?.transport === "direct" && bybitFeed?.state === "live", `${bybit?.key} ${bybitFeed?.url}`);
  await d.page.screenshot({ path: path.join(OUT, "dashboard-bybit-perp.png") });

  // ---- Coinbase: backend relay ----------------------------------------------------------------
  await selectWatch(d.page, "coinbase", "BTC/USD");
  const cb = await waitStream(d.page, (s) => s.key.startsWith("coinbase:") && s.state === "live" && s.lastUpdateAt, 60000);
  await d.page.waitForTimeout(6000);
  const cbAgain = await streamState(d.page);
  const relayFeed = await d.page.evaluate(() => window.__insightaxis.feed().relay);
  check(
    "Coinbase streams through the backend relay",
    cb?.transport === "relay" && relayFeed?.state === "live" && cbAgain?.lastUpdateAt > (cb?.lastUpdateAt ?? 0) - 1,
    `${cb?.key} state=${cbAgain?.state} relay=${relayFeed?.url}`,
  );
  check("relay WebSocket used only for relay venues", d.requests.filter((u) => u.includes("/ws/v1/live")).length >= 1);

  // ---- Yahoo: delayed, polled -----------------------------------------------------------------
  await selectWatch(d.page, "yahoo", "AAPL");
  const y = await waitStream(d.page, (s) => s.key.startsWith("yahoo:AAPL") && ["live", "closed"].includes(s.state), 60000);
  const yBars = await d.page.evaluate(() => window.__insightaxis.bars());
  const badge = await d.page.locator(".chart-status .badge").first().textContent();
  check("Yahoo equity loads, polled and marked delayed", y?.transport === "poll" && y?.delayed === true && yBars > 100 && /Delayed|Market closed/.test(badge ?? ""), `state=${y?.state} badge="${badge}" bars=${yBars}`);
  const tfDisabled = await d.page.locator('.chart-toolbar button:has-text("4h")').isDisabled();
  check("unsupported timeframe (4h on Yahoo) is disabled", tfDisabled);
  await d.page.screenshot({ path: path.join(OUT, "dashboard-yahoo.png") });

  // ---- Search palette -------------------------------------------------------------------------
  await d.page.keyboard.press("Control+k");
  const searched = (q) => d.page.waitForFunction((qq) => document.querySelector(".palette input")?.value === qq && /results across/.test(document.querySelector(".palette-caption")?.textContent ?? ""), q, { timeout: 30000 }).catch(() => {});
  await d.page.locator(".palette input").fill("gold");
  await searched("gold");
  const resultsText = await d.page.locator(".palette-list").innerText();
  check("universal search finds Yahoo and exchange symbols", /GC=F/.test(resultsText), resultsText.split("\n").slice(0, 4).join(" | "));
  await d.page.screenshot({ path: path.join(OUT, "search-palette.png") });
  await d.page.locator(".palette input").fill("ETH/USDT");
  await searched("ETH/USDT");
  const ethText = await d.page.locator(".palette-list").innerText();
  check("search returns the same pair on several exchanges", /Binance/.test(ethText) && /Bybit/.test(ethText), ethText.split("\n").slice(0, 6).join(" | "));
  await d.page.keyboard.press("Enter");
  const eth = await waitStream(d.page, (s) => s.key.includes("ETH/USDT") && s.state === "live", 60000);
  check("Enter opens the chosen symbol", eth?.key?.startsWith("binance:ETH/USDT") || eth?.key?.startsWith("bybit:ETH/USDT"), eth?.key);

  // The deliberate offline window makes the browser log failed requests; those are expected.
  const appErrors = d.errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(e));
  check("no console errors on dashboard (outside the simulated outage)", appErrors.length === 0, appErrors.slice(0, 3).join(" | "));
  const keyStorage = await d.page.evaluate(() => Object.keys(localStorage));
  check("browser storage holds only UI preferences", keyStorage.every((k) => k.startsWith("ia.")), keyStorage.join(","));

  // Motion toggle.
  await d.page.locator("button.motion-switch:has-text('Motion')").click();
  const motion = await d.page.evaluate(() => ({ off: document.documentElement.classList.contains("motion-off"), stored: localStorage.getItem("ia.motion.v1") }));
  check("Motion toggle switches instantly and persists", motion.off && motion.stored === "off", JSON.stringify(motion));
  await d.ctx.close();

  // ---- Atlas: 3D stage and heatmap ------------------------------------------------------------
  const a = await newPage({ viewport: { width: 1440, height: 900 } });
  await a.page.goto(`${BASE}/atlas/crypto`, { waitUntil: "domcontentloaded" });
  await a.page.waitForTimeout(3500);
  const stage = await a.page.evaluate(() => ({ ready: Boolean(document.querySelector(".crystal-canvas.ready canvas")), posterHidden: Boolean(document.querySelector(".poster.replaced")) }));
  check("Atlas 3D crystal renders via WebGL (R3F)", stage.ready && stage.posterHidden, JSON.stringify(stage));
  await a.page.goto(`${BASE}/atlas`, { waitUntil: "domcontentloaded" });
  await a.page.waitForSelector(".tile", { timeout: 30000 }).catch(() => {});
  const tiles = await a.page.locator(".tile").count();
  await a.page.getByRole("button", { name: "Global markets" }).click();
  await a.page.waitForFunction(() => /Yahoo/.test(document.querySelector(".heat-tools .count")?.textContent ?? ""), null, { timeout: 60000 }).catch(() => {});
  const gTiles = await a.page.locator(".tile").count();
  check("heatmap shows crypto and global tiles", tiles >= 20 && gTiles >= 15, `crypto ${tiles}, global ${gTiles}`);
  await a.page.screenshot({ path: path.join(OUT, "atlas.png"), fullPage: true });
  check("no console errors on atlas", a.errors.length === 0, a.errors.slice(0, 3).join(" | "));
  await a.ctx.close();

  // ---- Mobile ---------------------------------------------------------------------------------
  const m = await newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await m.page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await m.page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 60000 });
  await m.page.waitForTimeout(2500);
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const chartBox = await m.page.locator(".chart-host").boundingBox();
  check("mobile: no horizontal overflow, chart usable", overflow <= 0 && chartBox && chartBox.height >= 300, `overflow ${overflow}px, chart ${Math.round(chartBox?.width)}x${Math.round(chartBox?.height)}`);
  await m.page.screenshot({ path: path.join(OUT, "dashboard-mobile.png") });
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
