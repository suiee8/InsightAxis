// Phase 9.1 end-to-end checks against the Docker stack: the full verdict card, the chart overlay with its toggles,
// the position-size calculator, and the log / percent price scale.
//   node scripts/e2e/phase9-1.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = path.resolve("artifacts/e2e");
fs.mkdirSync(OUT, { recursive: true });
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const posted = [];
page.on("request", (r) => r.postData() && posted.push(r.postData()));

async function diff(a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const load = (s) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = `data:image/png;base64,${s}`; });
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
      let n = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 60) n++;
      return n / (da.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

try {
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.removeItem("ia.dashboard.v1");
    localStorage.removeItem("ia.risk.v1");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
  // 1h so the table has two higher timeframes.
  await page.getByRole("button", { name: "1h", exact: true }).click();
  await page.waitForFunction(() => (window.__insightaxis.loaded() ?? "").startsWith("binance:BTC/USDT:1h"), null, { timeout: 90000 });
  await page.waitForTimeout(1500);

  // ---- price scale ---------------------------------------------------------------------------------------
  const mode = () => page.evaluate(() => window.__insightaxis.priceScaleMode());
  check("price scale starts linear", (await mode()) === 0);
  await page.locator('[data-scale="log"]').click();
  await page.waitForTimeout(300);
  check("Log switches the price axis to logarithmic", (await mode()) === 1 && (await page.locator('[data-scale="log"]').getAttribute("aria-pressed")) === "true");
  // In log mode equal price ratios are equal distances; check with three prices around the last close.
  const spacing = await page.evaluate(() => {
    const b = window.__insightaxis.lastBar();
    const a = window.__insightaxis.project(b.t, b.c * 0.98);
    const m = window.__insightaxis.project(b.t, b.c);
    const z = window.__insightaxis.project(b.t, (b.c * b.c) / (b.c * 0.98));
    return a && m && z ? { lo: a.y - m.y, hi: m.y - z.y } : null;
  });
  check("in log mode equal ratios are equal distances on screen", spacing && Math.abs(spacing.lo - spacing.hi) < 1.5, JSON.stringify(spacing));
  await page.locator('[data-scale="percent"]').click();
  await page.waitForTimeout(300);
  check("% switches the price axis to percent change", (await mode()) === 2);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
  check("the scale choice survives a reload", (await mode()) === 2);
  await page.locator('[data-scale="normal"]').click();
  await page.waitForTimeout(300);
  check("Lin switches back", (await mode()) === 0);

  // ---- the full verdict ------------------------------------------------------------------------------------
  const clip = await page.locator(".chart-canvas").boundingBox();
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 180000 });
  await page.locator(".vd-run").click();
  const v = await (await resp).json();
  await page.waitForSelector(".vd", { timeout: 60000 });
  const card = await page.locator(".verdict").innerText();
  check("the bias uses the six-level scale and is never Strong while the gate is closed", ["Long", "Short", "Neutral", "No Trade", "Strong Long", "Strong Short"].includes(v.biasLabel) && !v.biasLabel.startsWith("Strong"), v.biasLabel);
  check("confidence 0-100 is shown with its level and labelled relative weight, uncalibrated", /Confidence: (low|medium|high) · (evidence lean )?\d{1,3}\/100/.test(card) && /relative weight of the evidence, uncalibrated/i.test(card), card.match(/Confidence:[^\n]*/)?.[0]);
  check("top factors are listed (at most three)", v.confidenceFactors.length <= 3 && (await page.locator(".vd-factors li").count()) === v.confidenceFactors.length);
  const rows = await page.locator(".vd-tf tbody tr").allInnerTexts();
  check("the per-timeframe table has 1D, 4H, 1H (chart) and 15M", rows.length === 4 && /^1D/.test(rows[0]) && /^4H/.test(rows[1]) && /^1H \(chart\)/.test(rows[2]) && /^15M/.test(rows[3]), rows.map((r) => r.split("\t")[0]).join(", "));
  check("every timeframe row is measured (Binance has all four)", v.timeframes.every((r) => r.bias !== "unavailable"), v.timeframes.map((r) => `${r.timeframe}:${r.bias}`).join(" "));
  const w = v.scenarios.map((s) => s.weight);
  check("primary and alternate scenarios with weights that sum to 100", v.scenarios.length === 2 && w[0] + w[1] === 100 && (await page.locator(".vd-scen li").count()) === 2, w.join("+"));
  check("scenario weights are the packet's weight facts", v.scenarios.every((s) => v.facts.find((f) => f.id === `scenario.${s.side}.weight`)?.value === s.weight));
  check("what would change my mind is listed", (await page.locator(".vd-mind li").count()) === v.changeMind.length && v.changeMind.length > 0);
  check("Elliott Wave block shows primary counts with relative scores", /Elliott Wave/.test(card) && /relative score \d\.\d\d/.test(card));
  check("no probability wording anywhere on the card except the disclaimer that scores are not probabilities", !/probab|odds\b|chance/i.test(card.replace(/not probabilities/gi, "")));

  // ---- overlay ---------------------------------------------------------------------------------------------
  const items = () => page.evaluate(() => window.__insightaxis.overlayItems());
  await page.waitForTimeout(800);
  const n0 = await items();
  check("the verdict overlay is drawn on the chart", n0 > 0, `${n0} items`);
  const on = await page.screenshot({ clip });
  await page.locator('[data-ov="all"]').uncheck();
  await page.waitForTimeout(300);
  const off = await page.screenshot({ clip });
  check("one switch hides the whole overlay", (await items()) === 0);
  const d1 = await diff(on, off);
  check("the overlay is visible on the chart (overlay on vs off)", d1 > 0.002, `${(d1 * 100).toFixed(2)}% of pixels`);
  await page.locator('[data-ov="all"]').check();
  await page.waitForTimeout(300);
  check("and shows it again", (await items()) === n0);
  const groups = await page.locator("[data-ov-group]").count();
  const lv = page.locator('[data-ov-group="levels"]');
  if (await lv.count()) {
    const nLv = v.overlay.filter((o) => o.group === "levels").length;
    await lv.uncheck();
    await page.waitForTimeout(300);
    check("a group switch hides exactly that group", (await items()) === n0 - nLv, `${await items()} of ${n0}, levels ${nLv}`);
    await lv.check();
  }
  const firstItem = page.locator("[data-ov-item]").first();
  await firstItem.locator("xpath=ancestor::details[1]").evaluate((d) => (d.open = true));
  await firstItem.uncheck();
  await page.waitForTimeout(300);
  check("an item switch hides one item", (await items()) === n0 - 1);
  await firstItem.check();
  check("overlay has groups for the plan, levels and Elliott Wave where present", groups >= 2, `${groups} groups`);
  await page.screenshot({ path: path.join(OUT, "phase9-1-verdict.png"), fullPage: true });
  // Another market: the overlay must go.
  await page.locator('.wl-item[data-symbol="ETH/USDT"]').click();
  await page.waitForTimeout(1500);
  check("switching market removes the overlay (it belonged to the other chart)", (await items()) === 0);

  // ---- plan and position size: find a market whose verdict has a plan -------------------------------------
  const markets = [["BTC/USDT", "1h"], ["ETH/USDT", "1h"], ["SOL/USDT", "1h"], ["BTC/USDT", "15m"], ["ETH/USDT", "15m"], ["BTC/USDT", "4h"], ["SOL/USDT", "4h"], ["ETH/USDT", "4h"]];
  let pv = null;
  for (const [sym, tfr] of markets) {
    await page.locator(`.wl-item[data-symbol="${sym}"]`).click();
    await page.getByRole("button", { name: tfr, exact: true }).click();
    await page.waitForFunction((k) => (window.__insightaxis.loaded() ?? "").startsWith(k), `binance:${sym}:${tfr}`, { timeout: 90000 });
    await page.waitForTimeout(800);
    const r = page.waitForResponse((x) => x.url().endsWith("/api/analyze"), { timeout: 180000 });
    await page.locator(".vd-run").click();
    const vv = await (await r).json();
    await page.waitForSelector(".vd", { timeout: 60000 });
    if (vv.plan) {
      pv = vv;
      console.log(`NOTE  plan found on ${sym} ${tfr}: ${vv.biasLabel}`);
      break;
    }
  }
  if (!pv) console.log("NOTE  no market in the list had a plan right now; the plan and position-size checks did not run");
  else {
    const v = pv;
    const card = await page.locator(".verdict").innerText();
    check("the overlay includes the plan: entry zone, stop, TP1 to TP3", ["plan.entry_zone", "plan.stop", "plan.t1", "plan.t2", "plan.t3"].every((id) => v.overlay.some((o) => o.id === id)));
    check("a directional verdict shows N/100 without the lean wording", /Confidence: (low|medium|high) · \d{1,3}\/100/.test(card));
    check("plan shows the entry zone and TP1 to TP3", /Entry zone/.test(card) && /TP1/.test(card) && /TP2/.test(card) && /TP3/.test(card) && v.plan.targets.length === 3);
    const account = page.locator(".vd-risk input").first();
    const riskPct = page.locator(".vd-risk input").nth(1);
    check("paper risk defaults to 0.5% and has a 1% input cap", (await riskPct.inputValue()) === "0.5" && (await riskPct.getAttribute("max")) === "1");
    const quote = page.waitForResponse((r) => r.url().endsWith(`/api/v1/ledger/${v.id}/risk`), { timeout: 45000 });
    await account.fill("10000");
    const reply = await quote;
    const risk = await reply.json();
    const out = page.locator(".vd-risk [aria-live]");
    if (risk.available) {
      await page.waitForFunction(() => document.querySelector(".vd-risk [aria-live]")?.textContent?.includes(" units"));
      const shown = Number((await out.innerText()).split(" units")[0].replace(/,/g, ""));
      const want = (10_000 * risk.notional_fraction) / risk.entry;
      check("size uses the volatility and risk limited paper notional", risk.stop_risk <= 0.005000001 && Math.abs(shown - want) / want < 1e-5);
    } else {
      await page.waitForFunction((reason) => document.querySelector(".vd-risk [aria-live]")?.textContent === reason, risk.reason);
      check("the paper risk limits explain why there is no suggested size", typeof risk.reason === "string" && risk.reason.length > 0);
    }
    check("account equity stays in the browser", !posted.some((body) => body.includes('"account":')) && reply.request().postDataJSON().risk_pct === 0.5);
    check("risk inputs are saved in this browser", (await page.evaluate(() => localStorage.getItem("ia.risk.v1"))) === JSON.stringify({ account: "10000", pct: "0.5" }));
    await page.screenshot({ path: path.join(OUT, "phase9-1-plan.png"), fullPage: true });
  }
  check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 200));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "phase9-1-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
