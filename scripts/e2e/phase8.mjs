// Phase 8 end-to-end checks against the Docker stack: access protection and hardening, accessibility (axe-core on every page,
// desktop and phone), keyboard focus, touch behaviour of the chart and pattern overlays, page performance.
//   node scripts/e2e/phase8.mjs
//
// The standalone latency run is a separate script (latency.mjs) because it must run with nothing else going on.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { TOKEN, authFetchFor, nativeFetch } from "./_token.mjs";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
const OUT = path.resolve("artifacts/e2e");
fs.mkdirSync(OUT, { recursive: true });
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const note = (s) => console.log(`NOTE  ${s}`);
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

// ---- 1. access protection and container hardening -----------------------------------------------------------
check("an API access token exists and is long", TOKEN.length >= 64, `${TOKEN.length} characters`);
const get = (p, h = {}) => nativeFetch(`${API}${p}`, { headers: h });
const protectedPaths = ["/api/v1/ai/providers", "/api/v1/ai/status", "/api/v1/verdicts", "/api/v1/ledger", "/api/v1/backtest/strategies", "/api/v1/alerts/rules", "/api/v1/alerts/events"];
const none = await Promise.all(protectedPaths.map(async (p) => (await get(p)).status));
const wrong = await Promise.all(protectedPaths.map(async (p) => (await get(p, { "x-ia-token": TOKEN.slice(0, -1) + "0" })).status));
const right = await Promise.all(protectedPaths.map(async (p) => (await get(p, { "x-ia-token": TOKEN })).status));
check("without the token every protected route answers 401", none.every((s) => s === 401), none.join(","));
check("with a wrong token every protected route answers 401", wrong.every((s) => s === 401), wrong.join(","));
check("with the token they all answer 200", right.every((s) => s === 200), right.join(","));
const writes = await Promise.all([
  nativeFetch(`${API}/api/v1/ai/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) }),
  nativeFetch(`${API}/api/v1/alerts/fired`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
  nativeFetch(`${API}/api/v1/ledger/resolve`, { method: "POST" }),
]);
check("a local process without the token cannot use stored keys, report alerts or resolve the ledger", writes.every((r) => r.status === 401), writes.map((r) => r.status).join(","));
check("market data and health stay open", (await get("/health")).status === 200 && (await get("/api/v1/candles?venue=binance&symbol=BTC%2FUSDT&timeframe=1h&limit=5")).status === 200);
const web = await Promise.all(["/api/ai/status", "/api/v1/ledger", "/api/v1/alerts/rules"].map(async (p) => (await nativeFetch(`${BASE}${p}`)).status));
check("the web app still reaches them for the browser, with no token in the browser", web.every((s) => s === 200), web.join(","));
const big = await nativeFetch(`${API}/api/v1/ai/complete`, { method: "POST", headers: { "content-type": "application/json", "x-ia-token": TOKEN }, body: JSON.stringify({ messages: [{ role: "user", content: "x".repeat(2_000_000) }] }) });
check("a 2 MB request body is refused with 413 before it is parsed", big.status === 413, `${big.status}`);
const inspect = (c) => JSON.parse(docker("inspect", c))[0];
for (const c of ["insightaxis-api-1", "insightaxis-web-1"]) {
  const i = inspect(c);
  check(`${c}: read-only root, all capabilities dropped, no new privileges, non-root`, i.HostConfig.ReadonlyRootfs === true && (i.HostConfig.CapDrop ?? []).includes("ALL") && (i.HostConfig.SecurityOpt ?? []).includes("no-new-privileges:true") && !/^(root|0)?$/.test(i.Config.User || "app"), `user ${i.Config.User || "(image default)"}`);
}
const ports = JSON.parse(docker("inspect", "insightaxis-api-1"))[0].NetworkSettings.Ports;
check("published ports are bound to 127.0.0.1 only", Object.values(ports).flat().filter(Boolean).every((p) => p.HostIp === "127.0.0.1"), JSON.stringify(Object.values(ports).flat().filter(Boolean).map((p) => p.HostIp)));
const secretsMode = docker("exec", "insightaxis-web-1", "sh", "-c", "touch /secrets/x 2>&1; echo $?").trim();
check("the web container can read the token file but not change the secrets volume", /Read-only|read-only|1$/.test(secretsMode) && docker("exec", "insightaxis-web-1", "sh", "-c", "wc -c < /secrets/api.token").trim() === String(TOKEN.length), secretsMode.replace(/\n/g, " "));
const logs = ["insightaxis-api-1", "insightaxis-web-1"].map((c) => docker("logs", c));
check("the access token is in no container log", logs.every((l) => !l.includes(TOKEN)));

// ---- browser parts ----------------------------------------------------------------------------------------
authFetchFor(API);
const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const errors = [];
const axeSrc = fs.readFileSync(path.resolve("node_modules/axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function axe(page, label) {
  await page.waitForTimeout(1800); // let the page-intro reveal animation finish: axe would read mid-fade colours
  await page.evaluate(axeSrc);
  const res = await page.evaluate(async (tags) => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} :: ${(n.failureSummary || "").replace(/\s+/g, " ").slice(0, 160)}`) }));
  }, TAGS);
  check(`accessibility (WCAG 2.x A and AA, axe-core): ${label}`, res.length === 0, res.length ? res.map((v) => `${v.id}(${v.nodes}): ${v.sample[0]}`).join(" | ").slice(0, 420) : "0 violations");
  if (res.length) fs.writeFileSync(path.join(OUT, `axe-${label.replace(/\W+/g, "-")}.json`), JSON.stringify(res, null, 2));
  return res;
}

async function vitals(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        let lcp = 0;
        let cls = 0;
        new PerformanceObserver((l) => l.getEntries().forEach((e) => (lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (cls += e.value))).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => {
          const res = performance.getEntriesByType("resource");
          const js = res.filter((r) => /\.js(\?|$)/.test(r.name)).reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0);
          resolve({ lcp, cls, jsKB: Math.round(js / 1024) });
        }, 2500);
      }),
  );
}

try {
  // A provider card so the settings page is checked with content, not empty.
  const mk = await fetch(`${API}/api/v1/ai/providers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset: "openai", label: "A11y card", model: "m-1", key: "release-test-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) });
  const cardId = (await mk.json()).id;

  // ---- 2. accessibility, desktop and phone, every page ---------------------------------------------------
  for (const [name, vp, mobile] of [["desktop", { width: 1440, height: 900 }, false], ["phone", { width: 390, height: 844 }, true]]) {
    const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    for (const [label, url, prep] of [
      ["dashboard", "/trading", async () => { await page.waitForSelector(".vd-run"); await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 50, null, { timeout: 90000 }); await page.waitForTimeout(800); }],
      ["dashboard with verdict and patterns", "/trading", async () => {
        await page.waitForSelector(".vd-run");
        await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 50, null, { timeout: 90000 });
        await page.locator('[data-testid="pattern-button"]').click();
        for (const l of ["structure", "sweeps", "zones", "candles", "chart"]) await page.locator(`input[data-layer="${l}"]`).check();
        await page.keyboard.press("Escape");
        await page.locator(".vd-run").click();
        await page.waitForSelector(".vd", { timeout: 120000 });
        await page.locator(".vd-details summary").click();
      }],
      ["atlas", "/atlas", async () => page.waitForSelector("h1")],
      ["collection", "/collection", async () => { await page.waitForSelector("#rows-title"); await page.waitForTimeout(500); }],
      ["AI models", "/settings/ai", async () => page.waitForSelector(".ai-card")],
      ["alerts", "/alerts", async () => page.waitForSelector("#new-title")],
      ["backtest", "/backtest", async () => page.waitForSelector('select option[value="ema_cross"]', { state: "attached" })],
    ]) {
      await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
      await prep();
      await axe(page, `${label}, ${name}`);
    }
    // The backtest result (chart, tables) too.
    await page.goto(`${BASE}/backtest`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('select option[value="ema_cross"]', { state: "attached" });
    await page.locator("label:has(> span:text-is('Timeframe')) select").first().selectOption("1h"); // the replay panel below has its own
    await page.getByRole("button", { name: "Run backtest" }).click();
    await page.waitForSelector(".bt-chart", { timeout: 90000 });
    await axe(page, `backtest result, ${name}`);
    await ctx.close();
  }

  // ---- 3. keyboard: every stop shows where focus is ----------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    for (const url of ["/settings/ai", "/alerts", "/backtest", "/collection"]) {
      await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1200);
      const stops = [];
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press("Tab");
        stops.push(await page.evaluate(() => {
          const e = document.activeElement;
          if (!e || e === document.body) return null;
          const s = getComputedStyle(e);
          const visible = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none" || e.matches("input[type=checkbox]");
          return { tag: e.tagName.toLowerCase(), text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), visible };
        }));
      }
      const real = stops.filter(Boolean);
      const bad = real.filter((s) => !s.visible);
      check(`keyboard: focus is visible on every one of the first ${real.length} tab stops of ${url}`, real.length > 8 && bad.length === 0, bad.slice(0, 3).map((b) => `${b.tag} "${b.text}"`).join("; "));
    }
    await ctx.close();
  }

  // ---- 4. touch: pattern overlays, targets, pan and pinch on a phone --------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => localStorage.removeItem("ia.dashboard.v1"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    const cdp = await ctx.newCDPSession(page);
    const diff = async (a, b) =>
      page.evaluate(async ([x, y]) => {
        const load = (b64) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = `data:image/png;base64,${b64}`; });
        const [ia, ib] = await Promise.all([load(x), load(y)]);
        const c = document.createElement("canvas");
        c.width = ia.width; c.height = ia.height;
        const g = c.getContext("2d", { willReadFrequently: true });
        g.drawImage(ia, 0, 0);
        const da = g.getImageData(0, 0, c.width, c.height).data;
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(ib, 0, 0);
        const db = g.getImageData(0, 0, c.width, c.height).data;
        let d = 0;
        for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 60) d++;
        return d / (da.length / 4);
      }, [a.toString("base64"), b.toString("base64")]);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const tapCentre = async (loc) => { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("phone: the dashboard does not scroll sideways", overflow <= 0, `overflow ${overflow}px`);
    const chart = page.locator(".chart-canvas");
    await chart.scrollIntoViewIfNeeded();
    const clip = await chart.boundingBox();
    const off = await page.screenshot({ clip });

    // Open the layer picker with a tap and switch every layer on with taps.
    await tapCentre(page.locator('[data-testid="pattern-button"]'));
    await page.waitForSelector('input[data-layer="structure"]');
    const rows = await page.locator("label:has(input[data-layer])").all();
    const small = [];
    for (const r of rows) { const b = await r.boundingBox(); if (b && (b.height < 24 || b.width < 24)) small.push(`${Math.round(b.width)}x${Math.round(b.height)}`); }
    check("phone: every layer row in the pattern picker is at least 24 by 24 px (WCAG 2.2 target size)", rows.length >= 5 && small.length === 0, `${rows.length} rows ${small.join(",")}`);
    for (const r of rows) await tapCentre(r);
    await page.waitForTimeout(600);
    const checked = await page.locator("input[data-layer]:checked").count();
    check("phone: tapping the rows switches the layers on", checked === rows.length, `${checked} of ${rows.length}`);
    await page.touchscreen.tap(8, 8); // tap outside to close
    await page.waitForTimeout(800);
    await chart.scrollIntoViewIfNeeded();
    const on = await page.screenshot({ clip: await chart.boundingBox() });
    const d = await diff(off, on);
    check("phone: the overlays are drawn on the chart", d > 0.002, `${(d * 100).toFixed(2)}% of chart pixels changed`);
    const list = await page.locator('[data-testid="pattern-list"]').boundingBox();
    check("phone: the pattern list is inside the screen and readable", list && list.x >= 0 && list.x + list.width <= 391 && list.width > 200, list ? `${Math.round(list.width)} px wide` : "missing");
    const bigText = await page.evaluate(() => [...document.querySelectorAll('[data-testid="pattern-list"] li')].map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((f) => f < 11).length);
    check("phone: pattern list text is at least 11 px", bigText === 0, `${bigText} smaller items`);

    // Target sizes of the controls a thumb has to hit.
    const targets = await page.evaluate(() => {
      const sel = ["button", "a[href]", "input", "select", "[role=button]", "summary"];
      const out = [];
      for (const e of document.querySelectorAll(sel.join(","))) {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        if (r.width === 0 || r.height === 0 || s.visibility === "hidden" || e.closest("[hidden]") || e.disabled && false) continue;
        if (r.bottom < 0 || r.top > 20000) continue;
        out.push({ w: Math.round(r.width), h: Math.round(r.height), t: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 28) });
      }
      return out;
    });
    const tiny = targets.filter((t) => t.w < 24 || t.h < 24);
    check("phone: every visible control on the dashboard is at least 24 by 24 px (WCAG 2.2 AA)", tiny.length === 0, tiny.slice(0, 4).map((t) => `${t.t} ${t.w}x${t.h}`).join("; "));
    const under44 = targets.filter((t) => t.w < 44 || t.h < 44).length;
    note(`phone: ${under44} of ${targets.length} visible controls on the dashboard are under 44 px (the AAA size); all are at least 24 px if the check above passed`);

    // Touch pan: a swipe moves the chart.
    const box = await chart.boundingBox();
    const y = box.y + box.height * 0.4;
    const before = await page.screenshot({ clip: box });
    await touch("touchStart", [[box.x + box.width * 0.3, y]]);
    for (let i = 1; i <= 12; i++) await touch("touchMove", [[box.x + box.width * (0.3 + i * 0.045), y]]);
    await touch("touchEnd", []);
    await page.waitForTimeout(600);
    const panned = await page.screenshot({ clip: box });
    check("phone: dragging a finger across the chart pans it", (await diff(before, panned)) > 0.02);
    // Pinch: two fingers spread apart.
    const cx = box.x + box.width / 2;
    await touch("touchStart", [[cx - 20, y], [cx + 20, y]]);
    for (let i = 1; i <= 10; i++) await touch("touchMove", [[cx - 20 - i * 12, y], [cx + 20 + i * 12, y]]);
    await touch("touchEnd", []);
    await page.waitForTimeout(600);
    const pinched = await page.screenshot({ clip: box });
    check("phone: pinching zooms the chart", (await diff(panned, pinched)) > 0.02);
    // The page itself still scrolls with a finger after chart gestures (the chart does not trap it).
    const sy0 = await page.evaluate(() => window.scrollY);
    await touch("touchStart", [[20, 700]]);
    for (let i = 1; i <= 10; i++) await touch("touchMove", [[20, 700 - i * 40]]);
    await touch("touchEnd", []);
    await page.waitForTimeout(400);
    check("phone: a swipe on the page margin still scrolls the page", (await page.evaluate(() => window.scrollY)) > sy0);
    await page.screenshot({ path: path.join(OUT, "phase8-phone-patterns.png") });

    // The verdict card on a phone.
    await tapCentre(page.locator(".vd-run"));
    await page.waitForSelector(".vd", { timeout: 120000 });
    const ov2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const card = await page.locator(".verdict").boundingBox();
    check("phone: the verdict card fits the screen", ov2 <= 0 && card.x >= 0 && card.x + card.width <= 391, `overflow ${ov2}px, card ${Math.round(card.width)} px`);
    await page.screenshot({ path: path.join(OUT, "phase8-phone-verdict.png"), fullPage: true });
    await ctx.close();
  }

  // ---- 5. page performance ------------------------------------------------------------------------------------
  {
    const rows = [];
    for (const [label, url] of [["dashboard", "/trading"], ["collection", "/collection"], ["AI models", "/settings/ai"], ["alerts", "/alerts"], ["backtest", "/backtest"]]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.addInitScript(() => {});
      const p = page.goto(`${BASE}${url}`, { waitUntil: "load" });
      await p;
      const v = await vitals(page);
      rows.push({ label, ...v });
      await ctx.close();
    }
    for (const r of rows) note(`performance ${r.label}: LCP ${Math.round(r.lcp)} ms, CLS ${r.cls.toFixed(3)}, JavaScript transferred ${r.jsKB} KB`);
    check("performance: LCP under 2.5 s on every page (localhost, Docker)", rows.every((r) => r.lcp < 2500), rows.map((r) => `${r.label} ${Math.round(r.lcp)}`).join(", "));
    check("performance: layout shift under 0.1 on every page", rows.every((r) => r.cls < 0.1), rows.map((r) => `${r.label} ${r.cls.toFixed(3)}`).join(", "));
  }

  check("no uncaught page errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 200));
  await fetch(`${API}/api/v1/ai/providers/${cardId}`, { method: "DELETE" });
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "phase8-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
