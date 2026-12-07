// Phase 4 end-to-end checks: structure and pattern layers on the live chart.
//   node scripts/e2e/phase4.mjs        (API on :8000, web on :3000)
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = path.resolve("artifacts/e2e");
const LIVE_WAIT_MS = Number(process.env.IA_LIVE_WAIT_MS ?? 100_000);
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

const ready = async (prefix = "binance:BTC/USDT:") => {
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
  await page.waitForFunction((p) => (window.__insightaxis?.loaded() ?? "").startsWith(p), prefix, { timeout: 90000 });
  await page.waitForTimeout(800);
};
const pats = () => page.evaluate(() => window.__insightaxis.patterns());
const sum = (c) => Object.values(c).reduce((a, b) => a + b, 0);

/** Share of pixels that differ between two screenshots of the same region, measured in the page. */
async function diffRatio(a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const load = (b64) =>
        new Promise((res) => {
          const img = new Image();
          img.onload = () => res(img);
          img.src = `data:image/png;base64,${b64}`;
        });
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      const c = document.createElement("canvas");
      c.width = ia.width;
      c.height = ia.height;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(ia, 0, 0);
      const da = g.getImageData(0, 0, c.width, c.height).data;
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(ib, 0, 0);
      const db = g.getImageData(0, 0, c.width, c.height).data;
      let diff = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 60) diff++;
      return diff / (da.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

try {
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.removeItem("ia.dashboard.v1");
    localStorage.removeItem("ia.drawings.v1");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();

  // ---- engines ran in the worker ----------------------------------------------------------------
  const p0 = await pats();
  check("every engine produced events on 2000 live bars", p0.counts.swing > 50 && p0.counts.structure > 5 && p0.counts.candle > 30, JSON.stringify(p0.counts));
  check("sweeps and zones are found on real data", p0.counts.sweep > 0 && p0.counts.zone > 0, `sweeps ${p0.counts.sweep}, zone events ${p0.counts.zone}`);
  check("layers are off by default and no list is shown", (await page.locator('[data-testid="pattern-list"]').count()) === 0 && (await page.locator('[data-testid="pattern-button"] .count').innerText()) === "0");

  // ---- drawing the layers --------------------------------------------------------------------
  const clip = await page.locator(".chart-canvas").boundingBox();
  const off = await page.screenshot({ clip });
  await page.locator('[data-testid="pattern-button"]').click();
  for (const l of ["structure", "sweeps", "zones", "candles", "chart"]) await page.locator(`input[data-layer="${l}"]`).check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  const on = await page.screenshot({ clip });
  const d = await diffRatio(off, on);
  check("turning the layers on changes the picture", d > 0.002, `${(d * 100).toFixed(2)}% of pixels differ`);
  const list = (await page.locator('[data-testid="pattern-list"]').innerText()).replace(/\s+/g, " ");
  check("the list shows counts and recent events", /swings\s+\d+/.test(list) && (await page.locator('[data-testid="pattern-list"] li').count()) >= 3, list.slice(0, 140));
  await page.screenshot({ path: path.join(OUT, "phase4-layers.png") });

  // Zoom in on the last 80 bars so labels are drawn, and look at it.
  await page.locator(".chart-host").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("+");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, "phase4-zoomed.png") });
  const zoomed = await page.screenshot({ clip });
  check("zoomed in, labels and zones are drawn (more ink than with layers off)", (await diffRatio(off, zoomed)) > 0.002);

  // Each layer switches off on its own.
  await page.locator('[data-testid="pattern-button"]').click();
  for (const l of ["structure", "sweeps", "zones", "candles", "chart"]) await page.locator(`input[data-layer="${l}"]`).uncheck();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  check("switching every layer off hides the list again", (await page.locator('[data-testid="pattern-list"]').count()) === 0);
  await page.locator('[data-testid="pattern-button"]').click();
  await page.locator('input[data-layer="candles"]').check();
  await page.locator('input[data-layer="zones"]').check();
  await page.keyboard.press("Escape");

  // ---- persistence ----------------------------------------------------------------------------
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  check("layer choice survives a reload", (await page.locator('[data-testid="pattern-button"] .count').innerText()) === "2");

  // ---- live: a new closed bar adds events and never changes earlier ones ----------------------------
  const before = await pats();
  const idsBefore = new Set(before.ids);
  const barsBefore = await page.evaluate(() => window.__insightaxis.bars());
  const t0 = Date.now();
  await page.waitForFunction((n) => window.__insightaxis.bars() > n, barsBefore, { timeout: LIVE_WAIT_MS }).catch(() => {});
  await page.waitForTimeout(2500);
  const after = await pats();
  const idsAfter = new Set(after.ids);
  const lost = [...idsBefore].filter((id) => !idsAfter.has(id));
  check("a new bar arrived during the check", (await page.evaluate(() => window.__insightaxis.bars())) > barsBefore, `${Math.round((Date.now() - t0) / 1000)} s`);
  check("no event that was shown disappeared or changed id when the bar closed", lost.length === 0, `lost ${lost.length}`);
  check("events only grow while live", sum(after.counts) >= sum(before.counts), `${sum(before.counts)} -> ${sum(after.counts)}`);

  // ---- other streams ---------------------------------------------------------------------------------
  await page.locator('.filter-list[aria-label="Timeframe"]').getByRole("button", { name: "5m", exact: true }).click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").endsWith(":5m"), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  const p5 = await pats();
  check("5m recomputes its own events", p5.counts.swing > 20 && JSON.stringify(p5.counts) !== JSON.stringify(after.counts), JSON.stringify(p5.counts));
  await page.locator('.wl-item[data-venue="yahoo"][data-symbol="AAPL"]').click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").startsWith("yahoo:AAPL:"), null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const pa = await pats();
  check("a delayed stock stream gets events too (no live feed needed)", sum(pa.counts) > 0, JSON.stringify(pa.counts));

  check("no console or page errors", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 300));
} catch (e) {
  check("script completed", false, String(e).slice(0, 400));
  await page.screenshot({ path: path.join(OUT, "phase4-failure.png") }).catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, "phase4-report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
const failed = report.checks.filter((c) => !c.ok).length;
console.log(`\n${report.checks.length - failed}/${report.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
