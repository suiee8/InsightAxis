// Phase 3 end-to-end checks: indicator picker, extra panes and legends, drawing tools,
// drawing persistence per symbol, undo/redo, and that panning still works with drawings present.
//
//   node scripts/e2e/phase3.mjs        (API on :8000, web on :3000)
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = path.resolve("artifacts/e2e");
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
  await page.waitForTimeout(600);
};
const drawings = () => page.evaluate(() => window.__insightaxis.drawings());
const legendRows = () => page.evaluate(() => [...document.querySelectorAll(".legend-pane .legend")].map((e) => e.textContent ?? ""));
const panes = () => page.evaluate(() => document.querySelectorAll(".legend-pane").length);
const box = async () => (await page.locator(".chart-canvas").boundingBox());
/** Position at a fraction of the plot width and of the price pane's height (0 = top). */
async function plotPoint(fx, fy) {
  const b = await box();
  const h = await page.evaluate(() => Number.parseFloat(document.querySelectorAll(".legend-pane")[1].style.top) - 6);
  return { x: b.x + b.width * 0.9 * fx, y: b.y + h * fy };
}async function clickAt(fx, fy) {
  const p = await plotPoint(fx, fy);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.up();
  return p;
}
const tool = (k) => page.locator(`.draw-rail [data-tool="${k}"]`).click();

try {
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.removeItem("ia.drawings.v1");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();

  // ---- indicators ------------------------------------------------------------------------
  let rows = await legendRows();
  check("default legend shows HMA 21, RSI 14 and MACD", rows.some((r) => r.includes("HMA 21")) && rows.some((r) => r.includes("RSI 14")) && rows.some((r) => r.includes("MACD 12 26 9")), rows.join(" | ").slice(0, 160));
  check("default panes: price, volume, RSI, MACD", (await panes()) === 4, String(await panes()));

  await page.locator('[data-testid="indicator-button"]').click();
  for (const key of ["bollinger:20:2", "supertrend:10:3", "adx:14", "rsidiv:14:5:5", "kama:10:2:30", "obv"]) {
    await page.locator(`input[data-key="${key}"]`).check();
  }
  await page.waitForFunction(() => [...document.querySelectorAll(".legend-pane .legend")].some((e) => (e.textContent ?? "").includes("ADX 14")), null, { timeout: 15000 });
  await page.waitForTimeout(800);
  rows = await legendRows();
  const boll = rows.find((r) => r.includes("Bollinger")) ?? "";
  check("Bollinger legend shows %B, bandwidth and bands", /%B\s+[\d.]+/.test(boll) && /bandwidth\s+[\d.]+%/.test(boll) && /upper\s+[\d,]+/.test(boll), boll.slice(0, 150));
  check("Supertrend legend shows direction and stop", rows.some((r) => /Supertrend/.test(r) && /(up|down) [\d,.]+/.test(r)));
  const adx = rows.find((r) => r.includes("ADX 14")) ?? "";
  check("ADX legend has ADX, +DI and -DI values", /adx\s+[\d.]+/.test(adx) && /plusDi/.test(adx) && /minusDi/.test(adx), adx.slice(0, 120));
  check("lag chips are shown for indicators", (await page.locator(".legend .lag").count()) >= 5, String(await page.locator(".legend .lag").count()));
  check("panes grow with oscillators (price, volume, RSI, MACD, ADX, OBV)", (await panes()) === 6, String(await panes()));
  check("picker keeps the stream (no history reload)", (await page.evaluate(() => window.__insightaxis.counters().snapshot)) >= 2);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: path.join(OUT, "phase3-indicators.png") });

  await page.locator('[data-testid="indicator-button"]').click();
  await page.locator('input[data-key="adx:14"]').uncheck();
  await page.waitForTimeout(800);
  check("unticking an oscillator removes its pane", (await panes()) === 5, String(await panes()));
  await page.keyboard.press("Escape");

  // ---- drawings --------------------------------------------------------------------------
  await tool("trend");
  const target = await plotPoint(0.55, 0.35);
  const cb0 = await box();
  const p0 = await page.evaluate(([x, y]) => window.__insightaxis.unproject(x, y), [target.x - cb0.x, target.y - cb0.y]);
  await clickAt(0.55, 0.35);
  await clickAt(0.75, 0.2);
  await page.waitForTimeout(100);
  let list = await drawings();
  check("trendline: two clicks create one drawing", list.length === 1 && list[0].kind === "trend", JSON.stringify(list.map((d) => d.kind)));
  check("anchor is stored in (time, price) at the clicked point", Math.abs(list[0].pts[0].t - p0.t) < 120_000 && Math.abs(list[0].pts[0].p / p0.p - 1) < 0.0005, `${list[0].pts[0].p} vs ${p0.p.toFixed(2)}`);
  check("tool deactivates after placing", (await page.locator('.draw-rail [aria-pressed="true"]').getAttribute("aria-label")) === "Select");

  await tool("hline");
  await clickAt(0.3, 0.55);
  await tool("rect");
  await clickAt(0.4, 0.6);
  await clickAt(0.5, 0.7);
  await tool("fib");
  await clickAt(0.2, 0.4);
  await clickAt(0.3, 0.2);
  await tool("measure");
  await clickAt(0.6, 0.6);
  await clickAt(0.7, 0.5);
  await tool("channel");
  await clickAt(0.1, 0.5);
  await clickAt(0.2, 0.4);
  await clickAt(0.2, 0.55);
  await tool("fibext");
  await clickAt(0.8, 0.3);
  await clickAt(0.85, 0.2);
  await clickAt(0.9, 0.28);
  list = await drawings();
  check("hline, rect, fib, measure, channel and fib extension are created", list.map((d) => d.kind).join(",") === "trend,hline,rect,fib,measure,channel,fibext", list.map((d) => d.kind).join(","));
  check("channel and fib extension keep three anchors", list.find((d) => d.kind === "channel")?.pts.length === 3 && list.find((d) => d.kind === "fibext")?.pts.length === 3);

  await tool("position");
  await clickAt(0.35, 0.45);
  await clickAt(0.45, 0.3);
  await page.waitForTimeout(150);
  list = await drawings();
  const pos = list.find((d) => d.kind === "position");
  check("position: stop is derived 1:1 below a long entry", pos && pos.pts.length === 3 && Math.abs(pos.pts[0].p - pos.pts[2].p - (pos.pts[1].p - pos.pts[0].p)) < 1e-6);
  const info = (await page.locator('[data-testid="drawing-info"]').innerText()).replace(/\s+/g, " ");
  check("position info shows R:R 1.00 and a risk-based size", /Long.*R:R\s*1\.00/.test(info) && /size\s+[\d.,]+\s+units/.test(info), info.slice(0, 160));

  await tool("text");
  const tp = await plotPoint(0.62, 0.8);
  await page.mouse.click(tp.x, tp.y);
  await page.locator(".draw-prompt input").fill("Order block");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  list = await drawings();
  check("text tool stores the label", list.at(-1)?.kind === "text" && list.at(-1)?.text === "Order block");

  await page.screenshot({ path: path.join(OUT, "phase3-drawings.png") });

  // ---- editing --------------------------------------------------------------------------
  // Drag the position's target handle upward: R:R must change.
  const before = (await drawings()).find((d) => d.kind === "position");
  const hp = await page.evaluate(([t, p]) => window.__insightaxis.project(t, p), [before.pts[1].t, before.pts[1].p]);
  const cb = await box();
  await page.mouse.move(cb.x + hp.x, cb.y + hp.y);
  await page.mouse.down();
  await page.mouse.move(cb.x + hp.x, cb.y + hp.y - 40, { steps: 6 });
  await page.mouse.up();
  const after = (await drawings()).find((d) => d.kind === "position");
  check("dragging the target handle raises the target and R:R", after.pts[1].p > before.pts[1].p && after.pts[2].p === before.pts[2].p, `${before.pts[1].p.toFixed(1)} -> ${after.pts[1].p.toFixed(1)}`);
  const info2 = (await page.locator('[data-testid="drawing-info"]').innerText()).replace(/\s+/g, " ");
  check("info panel follows the edit (R:R > 1)", /R:R\s*(1\.[1-9]|[2-9])/.test(info2), info2.slice(0, 80));

  await page.locator(".chart-host").focus();
  await page.keyboard.press("Control+z");
  const undone = (await drawings()).find((d) => d.kind === "position");
  check("Ctrl+Z undoes the whole drag in one step", Math.abs(undone.pts[1].p - before.pts[1].p) < 1e-9);
  await page.keyboard.press("Control+Shift+z");
  const redone = (await drawings()).find((d) => d.kind === "position");
  check("Ctrl+Shift+Z redoes it", Math.abs(redone.pts[1].p - after.pts[1].p) < 1e-9);

  // Pan with drawings present: dragging empty chart still scrolls.
  const r0 = await page.evaluate(() => window.__insightaxis.counters());
  const e0 = await box();
  await page.mouse.move(e0.x + e0.width * 0.5, e0.y + e0.height * 0.9);
  await page.mouse.down();
  await page.mouse.move(e0.x + e0.width * 0.5 + 220, e0.y + e0.height * 0.9, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const r1 = await page.evaluate(() => window.__insightaxis.counters());
  check("panning still works with drawings on the chart", r1.rawFrom !== r0.rawFrom, `${r0.rawFrom} -> ${r1.rawFrom}`);
  const n = (await drawings()).length;
  check("panning did not move or add drawings", n === 9, String(n));

  // Selection and delete.
  await page.keyboard.press("Escape");
  const ln = (await drawings()).find((d) => d.kind === "hline");
  const lp = await page.evaluate(([t, p]) => window.__insightaxis.project(t, p), [ln.pts[0].t, ln.pts[0].p]);
  const cc = await box();
  await page.mouse.click(cc.x + cc.width * 0.12, cc.y + lp.y);
  await page.waitForTimeout(100);
  await page.locator(".chart-host").focus();
  await page.keyboard.press("Delete");
  check("click selects a drawing and Delete removes it", (await drawings()).length === n - 1 && !(await drawings()).some((d) => d.kind === "hline"));

  // ---- persistence and per-symbol scope -------------------------------------------------------
  await page.waitForTimeout(700); // debounce
  const saved = await drawings();
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  const restored = await drawings();
  check("drawings survive a reload", restored.length === saved.length && restored.length >= 8, `${restored.length}/${saved.length}`);
  check("indicator choice survives a reload", (await page.locator(".legend .ind-label", { hasText: "Bollinger" }).count()) === 1);

  await page.locator('.filter-list[aria-label="Timeframe"]').getByRole("button", { name: "5m", exact: true }).click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").endsWith(":5m"), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const on5 = await drawings();
  check("drawings stay anchored when the timeframe changes", on5.length === saved.length && Math.abs(on5[0].pts[0].t - saved[0].pts[0].t) < 1, `${on5.length}`);
  const vis = await page.evaluate(([t, p]) => window.__insightaxis.project(t, p), [on5[0].pts[0].t, on5[0].pts[0].p]);
  check("anchor maps to a pixel on the new timeframe", vis && Number.isFinite(vis.x) && Number.isFinite(vis.y));

  await page.locator('.wl-item[data-venue="binance"][data-symbol="ETH/USDT"]').click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").startsWith("binance:ETH/USDT:"), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  check("another symbol starts with its own (empty) drawing set", (await drawings()).length === 0);
  await page.locator('.wl-item[data-venue="binance"][data-symbol="BTC/USDT"]').click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").startsWith("binance:BTC/USDT:"), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  check("switching back restores the first symbol's drawings", (await drawings()).length === saved.length);

  // Heikin-Ashi style keeps indicators and drawings.
  await page.locator('.filter-list[aria-label="Chart style"] button', { hasText: "Heikin-Ashi" }).click();
  await page.waitForTimeout(600);
  check("Heikin-Ashi style keeps drawings and legend", (await drawings()).length === saved.length && (await legendRows()).some((r) => r.includes("Bollinger")));

  check("no console or page errors", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 300));
  await page.screenshot({ path: path.join(OUT, "phase3-final.png") });
} catch (e) {
  check("script completed", false, String(e).slice(0, 400));
  await page.screenshot({ path: path.join(OUT, "phase3-failure.png") }).catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, "phase3-report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
const failed = report.checks.filter((c) => !c.ok).length;
console.log(`\n${report.checks.length - failed}/${report.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
