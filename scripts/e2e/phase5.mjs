// Phase 5 end-to-end checks: volume delta and CVD from real taker-buy volume, live order-book imbalance, Elliott Wave.
//   node scripts/e2e/phase5.mjs        (API on :8000, web on :3000)
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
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
  await page.waitForTimeout(1000);
};
const legend = () => page.evaluate(() => [...document.querySelectorAll(".legend-pane .legend")].map((e) => e.textContent ?? ""));
const pickIndicators = async (keys) => {
  await page.locator('[data-testid="indicator-button"]').click();
  for (const k of keys) await page.locator(`input[data-key="${k}"]`).check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1200);
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

async function diffRatio(a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const load = (b64) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = `data:image/png;base64,${b64}`; });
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
      let d = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 60) d++;
      return d / (da.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

try {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.removeItem("ia.dashboard.v1");
    localStorage.removeItem("ia.drawings.v1");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();

  // ---- the API carries real taker-buy volume for Binance and null elsewhere --------------------------
  const binanceApi = await (await fetch(`${API}/api/v1/candles?venue=binance&symbol=${encodeURIComponent("BTC/USDT")}&timeframe=1m&limit=2000`)).json();
  const bv = binanceApi.columns.bv;
  const closedBv = bv.filter((_, i) => binanceApi.columns.is_closed[i]);
  check("Binance candles carry taker-buy volume on every closed bar", closedBv.length > 1900 && closedBv.every((x) => typeof x === "number" && x >= 0), `${closedBv.length} bars`);
  check("buy volume never exceeds total volume", closedBv.every((x, i) => x <= binanceApi.columns.v[i] + 1e-9));
  const bybitApi = await (await fetch(`${API}/api/v1/candles?venue=bybit&symbol=${encodeURIComponent("BTC/USDT")}&timeframe=1m&limit=200`)).json();
  check("Bybit candles say null, not zero (no split is reported)", bybitApi.columns.bv.every((x) => x === null));

  // ---- volume delta and CVD in the chart, against the API ----------------------------------------------
  await pickIndicators(["vdelta", "cvd"]);
  let rows = await legend();
  const vd = rows.find((r) => r.includes("Volume delta")) ?? "";
  const cvd = rows.find((r) => r.includes("CVD")) ?? "";
  check("both panes appear with numbers, not n/a, on Binance spot", /Volume delta[^\d-]*[-\d.,KMB]+/.test(vd) && !vd.includes("n/a") && !cvd.includes("n/a"), `${vd.slice(0, 60)} | ${cvd.slice(0, 60)}`);

  // Pick a closed bar two back, recompute both values from the API's independent copy of that session.
  const pageVd = await page.evaluate(() => window.__insightaxis.indicator("vdelta", "value", 3));
  const pageCvd = await page.evaluate(() => window.__insightaxis.indicator("cvd", "value", 3));
  const fresh = await (await fetch(`${API}/api/v1/candles?venue=binance&symbol=${encodeURIComponent("BTC/USDT")}&timeframe=1m&limit=2000`)).json();
  const c = fresh.columns;
  const idx = c.ts.indexOf(pageVd.t);
  check("the bar the page names exists in the API data", idx >= 0 && c.is_closed[idx], `t=${pageVd.t}`);
  const delta = 2 * c.bv[idx] - c.v[idx];
  check("volume delta in the chart equals 2 x buy volume - volume from the API", Math.abs(pageVd.v - delta) <= 1e-6 * Math.max(1, Math.abs(delta)), `page ${pageVd.v.toFixed(6)} api ${delta.toFixed(6)}`);
  const day = Math.floor(pageVd.t / 86_400_000);
  let sum = 0;
  for (let i = 0; i <= idx; i++) if (Math.floor(c.ts[i] / 86_400_000) === day) sum += 2 * c.bv[i] - c.v[i];
  check("CVD in the chart equals the running sum since 00:00 UTC computed from the API", Math.abs(pageCvd.v - sum) <= 1e-5 * Math.max(1, Math.abs(sum)), `page ${pageCvd.v.toFixed(4)} api ${sum.toFixed(4)}`);
  await page.screenshot({ path: path.join(OUT, "phase5-orderflow.png") });

  // A feed without the split says so.
  await page.locator('.wl-item[data-venue="yahoo"][data-symbol="AAPL"]').click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").startsWith("yahoo:AAPL:"), null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  rows = await legend();
  check("a venue without the split shows n/a, never a made-up number", rows.some((r) => r.includes("Volume delta") && r.includes("n/a")) && rows.some((r) => r.includes("CVD") && r.includes("n/a")), rows.filter((r) => r.includes("CVD")).join("").slice(0, 80));
  await page.locator('.wl-item[data-venue="binance"][data-symbol="BTC/USDT"]').click();
  await ready();

  // ---- order-book imbalance, live ---------------------------------------------------------------------------------------
  await page.waitForFunction(() => (window.__insightaxis.book()?.series.length ?? 0) >= 15, null, { timeout: 60000 }).catch(() => {});
  const book = await page.evaluate(() => window.__insightaxis.book());
  check("a reading arrives and is inside [-1, 1]", book && Math.abs(book.reading.obi) <= 1 && book.reading.bid > 0 && book.reading.ask > 0 && book.reading.levels === 10, JSON.stringify(book?.reading));
  const chip = (await page.locator("text=book imbalance").first().locator("..").innerText()).replace(/\s+/g, " ");
  check("the status bar shows the value and says what it is", /book imbalance\s+[+−]\d\.\d\d/.test(chip), chip.slice(0, 80));
  // An independent connection to the same public stream, in node. Each reading the page took is paired with the
  // message node received closest in time; both see the same book, so they should agree closely.
  const ws = new WebSocket("wss://stream.binance.com:9443/ws/btcusdt@depth10@100ms");
  const msgs = [];
  ws.onmessage = (ev) => {
    const d = JSON.parse(ev.data);
    if (!d.bids) return;
    const s = (rows) => rows.slice(0, 10).reduce((a, r) => a + Number(r[1]), 0);
    const b = s(d.bids);
    const a = s(d.asks);
    msgs.push({ t: Date.now(), obi: (b - a) / (b + a) });
  };
  const readings = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    const bk = await page.evaluate(() => window.__insightaxis.book());
    if (bk && Date.now() - bk.at < 1500 && (!readings.length || readings.at(-1).at !== bk.at)) readings.push({ at: bk.at, obi: bk.reading.obi });
    await new Promise((r) => setTimeout(r, 400));
  }
  ws.close();
  const diffs = [];
  for (const r of readings) {
    const near = msgs.reduce((best, m) => (Math.abs(m.t - r.at) < Math.abs(best.t - r.at) ? m : best), msgs[0]);
    if (near && Math.abs(near.t - r.at) < 200) diffs.push(Math.abs(near.obi - r.obi));
  }
  diffs.sort((x, y) => x - y);
  const median = diffs[Math.floor(diffs.length / 2)];
  check("the page's imbalance matches an independent connection to the same stream, reading by reading", diffs.length >= 10 && median < 0.1, `${diffs.length} pairs, median difference ${median?.toFixed(4)}, max ${diffs.at(-1)?.toFixed(3)}`);  await page.locator('.wl-item[data-venue="bybit"]').first().click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").startsWith("bybit:"), null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  check("a venue without a depth feed says n/a", (await page.locator("text=book imbalance").first().locator("..").innerText()).includes("n/a"));
  await page.locator('.wl-item[data-venue="binance"][data-symbol="BTC/USDT"]').click();
  await ready();

  // ---- Elliott Wave ----------------------------------------------------------------------------------------------------------------------
  const clip = await page.locator(".chart-canvas").boundingBox();
  const off = await page.screenshot({ clip });
  await page.locator('[data-testid="pattern-button"]').click();
  for (const l of ["ewMinor", "ewIntermediate", "ewMajor"]) await page.locator(`input[data-layer="${l}"]`).check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1200);
  const ew = await page.evaluate(() => window.__insightaxis.ew());
  const deg = Object.keys(ew.snapshots);
  check("candidates exist at several degrees", deg.length >= 2, deg.join(", "));
  const all = Object.values(ew.snapshots).flatMap((s) => s.candidates);
  check("every candidate passes every hard rule it was checked against", all.length > 0 && all.every((cd) => cd.rules.filter((r) => r.kind === "hard").every((r) => r.pass)), `${all.length} candidates`);
  check("candidates are ranked by score within each snapshot", Object.values(ew.snapshots).every((s) => s.candidates.every((cd, i, a) => i === 0 || a[i - 1].score >= cd.score)));
  const list = (await page.locator('[data-testid="ew-list"]').innerText()).replace(/\s+/g, " ");
  check("the list names the best count, its score and its invalidation level", /score\s+\d\.\d\d/.test(list) && /Invalid on a close (above|below)/.test(list), list.slice(0, 160));
  await page.locator('[data-testid="ew-list"] summary').first().click();
  const tableRows = await page.locator('[data-testid="ew-list"] details[open] tbody tr').count();
  // As many rows as the shown count has rules: a developing A-B count checks only 2, a full impulse more.
  const shownDeg = (await page.locator('[data-testid="ew-list"] summary b').first().innerText()).trim();
  const wantRules = ew.snapshots[shownDeg]?.candidates[0]?.rules.length ?? -1;
  check("opening it shows every rule with the number used", tableRows >= 2 && tableRows === wantRules, `${tableRows} rows, ${wantRules} rules on the ${shownDeg} count`);
  const on = await page.screenshot({ clip });
  const d = await diffRatio(off, on);
  check("the count is drawn on the chart", d > 0.001, `${(d * 100).toFixed(2)}% of pixels differ`);
  await page.screenshot({ path: path.join(OUT, "phase5-elliott.png") });

  const before = await page.evaluate(() => window.__insightaxis.ew());
  await page.locator('.filter-list[aria-label="Timeframe"]').getByRole("button", { name: "5m", exact: true }).click();
  await page.waitForFunction(() => (window.__insightaxis?.loaded() ?? "").endsWith(":5m"), null, { timeout: 60000 });
  await page.waitForTimeout(1200);
  const m5 = await page.evaluate(() => window.__insightaxis.ew());
  check("5m has its own candidates", Object.keys(m5.snapshots).length >= 1 && JSON.stringify(Object.values(m5.snapshots).map((s) => s.index)) !== JSON.stringify(Object.values(before.snapshots).map((s) => s.index)));

  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  check("the Elliott choices survive a reload", (await page.locator('[data-testid="pattern-button"] .count').innerText()) === "3");

  check("no console or page errors", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 300));
} catch (e) {
  check("script completed", false, String(e).slice(0, 500));
  await page.screenshot({ path: path.join(OUT, "phase5-failure.png") }).catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, "phase5-report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
const failed = report.checks.filter((c) => !c.ok).length;
console.log(`\n${report.checks.length - failed}/${report.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
