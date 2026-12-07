// Phase 7 end-to-end checks against the Docker stack: ledger auto-resolution, calibration gate, comparison,
// backtest (cross-checked against an independent JavaScript implementation), and alerts.
//   node scripts/e2e/phase7.mjs        (API on :8000, web on :3000, docker running)
//
// Nothing here reaches a real push service with a real subscription unless the browser manages to create one;
// that outcome is printed as a NOTE and is not counted as a check.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { authFetchFor } from "./_token.mjs";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
const OUT = path.resolve("artifacts/e2e");
authFetchFor(API);
fs.mkdirSync(OUT, { recursive: true });
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const j = async (url, init) => (await fetch(url, init)).json();
const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

// ---- independent expectations ---------------------------------------------------------------------------
const TF = 60_000;
/** The ledger rules, written again in JavaScript from the documented description. */
function expectPlan(p, bars, createdAt, horizon = 48) {
  const first = Math.ceil(createdAt / TF) * TF;
  const long = p.side === "long";
  const risk = Math.abs(p.entry - p.stop);
  const rOf = (x) => ((long ? x - p.entry : p.entry - x)) / risk;
  let seen = 0;
  for (const b of bars) {
    if (b.t < first) continue;
    if (seen >= horizon) break;
    seen++;
    const stopHit = long ? b.l <= p.stop : b.h >= p.stop;
    const tpHit = long ? b.h >= p.target : b.l <= p.target;
    if (stopHit) {
      const fill = long ? Math.min(p.stop, b.o) : Math.max(p.stop, b.o);
      return { outcome: "sl", exit_ts: b.t, exit_price: fill, r: rOf(fill), ambiguous: tpHit };
    }
    if (tpHit) return { outcome: "tp", exit_ts: b.t, exit_price: p.target, r: rOf(p.target), ambiguous: false };
    if (p.inv != null && (long ? b.c < p.inv : b.c > p.inv)) return { outcome: "invalidated", exit_ts: b.t, exit_price: b.c, r: rOf(b.c), ambiguous: false };
    if (seen === horizon) return { outcome: "expired", exit_ts: b.t, exit_price: b.c, r: rOf(b.c), ambiguous: false };
  }
  return { outcome: null };
}

function emaTalib(x, n) {
  const out = new Array(x.length).fill(NaN);
  if (x.length < n) return out;
  let s = 0;
  for (let i = 0; i < n; i++) s += x[i];
  out[n - 1] = s / n;
  const k = 2 / (n + 1);
  for (let i = n; i < x.length; i++) out[i] = x[i] * k + out[i - 1] * (1 - k);
  return out;
}

/** Long-only EMA cross, next-open fills, per-side fee and slippage, forced exit at the last close. */
function jsBacktest(bars, fast, slow, feeBps, slipBps) {
  const c = bars.map((b) => b.c);
  const f = emaTalib(c, fast);
  const s = emaTalib(c, slow);
  const target = c.map((_, i) => (Number.isFinite(f[i]) && Number.isFinite(s[i]) && f[i] > s[i] ? 1 : 0));
  const fee = feeBps / 1e4;
  const slip = slipBps / 1e4;
  let eq = 1;
  let pos = 0;
  let base = 1;
  let entryFill = 1;
  let trades = 0;
  for (let j = 1; j < bars.length; j++) {
    const want = target[j - 1];
    if (want !== pos) {
      if (pos === 1) {
        eq = base * ((bars[j].o * (1 - slip)) / entryFill) * (1 - fee);
        trades++;
      }
      if (want === 1) {
        eq *= 1 - fee;
        base = eq;
        entryFill = bars[j].o * (1 + slip);
      }
      pos = want;
    }
    if (pos === 1) eq = base * (bars[j].c / entryFill);
  }
  if (pos === 1) {
    const px = bars[bars.length - 1].c * (1 - slip);
    eq = base * (px / entryFill) * (1 - fee);
    trades++;
  }
  return { total_return: eq - 1, trades };
}

const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
await ctx.grantPermissions(["notifications"], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

try {
  // ---- 0. clean slate for the things this run creates ---------------------------------------------------
  for (const r of (await j(`${API}/api/v1/alerts/rules`)).rules) await fetch(`${API}/api/v1/alerts/rules/${r.id}`, { method: "DELETE" });

  // ---- 1. ledger: auto-resolution against real Binance bars --------------------------------------------
  const cd = await j(`${API}/api/v1/candles?venue=binance&symbol=${encodeURIComponent("BTC/USDT")}&timeframe=1m&limit=400`);
  const col = cd.columns;
  const bars = col.ts.map((t, i) => ({ t, o: col.o[i], h: col.h[i], l: col.l[i], c: col.c[i] })).filter((_, i) => col.is_closed[i]);
  const k = bars.length - 130; // created 130 minutes ago: 128 closed bars have followed
  const created = bars[k].t + 30_000;
  const entry = bars[k].c;
  const after = bars.slice(k + 1);
  const hi = (n) => Math.max(...after.slice(0, n).map((b) => b.h));
  const lo = (n) => Math.min(...after.slice(0, n).map((b) => b.l));
  const minClose = (n) => Math.min(...after.slice(0, n).map((b) => b.c));
  const tag = Math.random().toString(16).slice(2, 8);
  // Levels taken from what the next bars actually did, so each plan ends the way its name says.
  const up = Math.max(hi(20) - entry, entry * 0.0002);
  const down = Math.max(entry - minClose(30), entry * 0.0002);
  const plans = {
    tp: { side: "long", entry, stop: entry * 0.5, target: entry + up * 0.5, inv: null },
    sl: { side: "short", entry, stop: entry + up * 0.5, target: entry * 0.5, inv: null },
    exp: { side: "long", entry, stop: entry * 0.5, target: entry * 1.5, inv: null },
    inv: { side: "long", entry, stop: entry * 0.5, target: entry * 1.5, inv: entry - down * 0.5 },
  };
  const verdictBody = (id, p, extra = {}) => ({
    id, createdAt: created, symbol: "BTC/USDT", venue: "binance", timeframe: "1m", source: "engine", provider: null, bias: p ? p.side : "neutral",
    confidence: "medium", packetHash: "e".repeat(64), attempts: [], validation: { retried: false }, summary: "e2e",
    plan: p ? { side: p.side, entry: p.entry, stop: p.stop, invalidation: p.inv, targets: [p.target, p.target * 1.01], rr: [Math.abs(p.target - p.entry) / Math.abs(p.entry - p.stop), 3], basis: [] } : null,
    ...extra,
  });
  const ids = Object.fromEntries(Object.keys(plans).map((n) => [n, `e2e-${tag}-${n}`]));
  for (const [n, p] of Object.entries(plans)) check(`ledger: ${n} verdict saved`, (await post(`${API}/api/v1/verdicts`, verdictBody(ids[n], p))).status === 201);
  await post(`${API}/api/v1/verdicts`, verdictBody(`e2e-${tag}-young`, { side: "long", entry, stop: entry * 0.5, target: entry * 1.5, inv: null }, { createdAt: Date.now() }));
  await post(`${API}/api/v1/verdicts`, verdictBody(`e2e-${tag}-none`, null));
  const res = await (await fetch(`${BASE}/api/v1/ledger/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
  check("ledger: resolve ran through the web proxy without errors", res.errors === 0 && res.checked >= 4, JSON.stringify(res));
  const rows = Object.fromEntries((await j(`${BASE}/api/v1/ledger?limit=500`)).rows.map((r) => [r.verdict_id, r]));
  for (const [n, p] of Object.entries(plans)) {
    const want = expectPlan(p, bars, created);
    const got = rows[ids[n]];
    const same = got && got.outcome === want.outcome && got.exit_ts === want.exit_ts && Math.abs(got.exit_price - want.exit_price) < 1e-6 && Math.abs(got.r - want.r) < 1e-9 && got.ambiguous === want.ambiguous;
    check(`ledger: ${n} resolved as ${want.outcome} at the right bar, price and R`, same, `${got?.outcome}@${got?.exit_ts} R=${got?.r?.toFixed(4)} vs ${want.outcome}@${want.exit_ts} R=${want.r?.toFixed(4)}`);
  }
  check("ledger: the four outcomes (tp, sl, invalidated, expired) all occurred", ["tp", "sl", "invalidated", "expired"].every((o) => Object.values(plans).some((_, i) => rows[Object.values(ids)[i]]?.outcome === o)));
  check("ledger: a young verdict stays open and a neutral one is not scored", rows[`e2e-${tag}-young`]?.status === "open" && rows[`e2e-${tag}-none`]?.status === "no_plan");

  // ---- 2. comparison data, then the Collection page ------------------------------------------------------
  const prov = (label, model) => ({ id: label, label, preset: "custom", model });
  await post(`${API}/api/v1/verdicts`, verdictBody(`e2e-${tag}-cmp1`, null, { source: "model", provider: prov(`E2E Alpha ${tag}`, "alpha-1"), attempts: [{ provider: `E2E Alpha ${tag}`, model: "alpha-1", ok: true, ms: 120 }] }));
  await post(`${API}/api/v1/verdicts`, verdictBody(`e2e-${tag}-cmp2`, null, { source: "engine", attempts: [{ provider: `E2E Beta ${tag}`, model: "beta-1", ok: false, error: "HTTP 500", ms: 40 }, { provider: `E2E Beta ${tag}`, model: "beta-1", ok: true, ms: 90 }], fallbackReason: "failed validation" }));
  await page.goto(`${BASE}/collection`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#rows-title");
  await page.waitForTimeout(600);
  const coll = await page.locator("main, body").first().innerText();
  check("Collection shows the verdict ledger with outcomes", /target hit/.test(coll) && /stop hit/.test(coll) && /invalidated/.test(coll) && /expired/.test(coll) && /open \(\d+ of 48 bars\)/.test(coll) && /not scored/.test(coll));
  check("calibration says 'insufficient data' and gives no win rate below the minimum", /insufficient data \(\d+ of 30 resolved\)/.test(coll) && !/% won/.test(coll));
  check("Strong is locked and the reason is shown", /Strong is locked\./.test(coll) && /insufficient data/.test(coll));
  check("the comparison screen lists each provider and model plus engine-only", coll.includes(`E2E Alpha ${tag} · alpha-1`) && coll.includes(`E2E Beta ${tag} · beta-1`) && /Engine only/.test(coll));
  const cmp = (await j(`${API}/api/v1/ledger/comparison`)).rows;
  const beta = cmp.find((r) => r.provider === `E2E Beta ${tag}`);
  check("comparison counts calls, failed calls and validator rejections per model", beta?.calls === 2 && beta?.call_failures === 1 && beta?.validation_failures === 1, JSON.stringify({ calls: beta?.calls, f: beta?.call_failures, v: beta?.validation_failures }));
  await page.screenshot({ path: path.join(OUT, "phase7-ledger.png"), fullPage: true });

  // ---- 3. the verdict card never shows Strong while the gate is closed ----------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vd-run");
  await page.locator(".vd-run").click();
  await page.waitForSelector(".vd", { timeout: 120000 });
  const conf = await page.locator(".vd-conf").innerText();
  check("verdict card: confidence is never labelled strong while the gate is closed", !/strong/i.test(conf), conf);
  const card = await page.locator(".verdict").innerText();
  check("verdict card: a high-confidence verdict says Strong is locked (or the verdict is not high)", !/confidence: high/i.test(card) || /Strong is locked/.test(card));
  const saved = (await j(`${BASE}/api/v1/ledger?limit=5`)).rows[0];
  check("an analysis created its ledger row", saved && ["open", "no_plan"].includes(saved.status) && saved.source === "engine", saved?.verdict_id);

  // ---- 4. backtest: UI result equals an independent implementation ---------------------------------------
  const bt = await j(`${API}/api/v1/candles?venue=binance&symbol=${encodeURIComponent("BTC/USDT")}&timeframe=1h&limit=1500`);
  const hb = bt.columns.ts.map((t, i) => ({ t, o: bt.columns.o[i], h: bt.columns.h[i], l: bt.columns.l[i], c: bt.columns.c[i] })).filter((_, i) => bt.columns.is_closed[i]);
  const body = { venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 1500, strategy: "ema_cross", params: { fast: 9, slow: 21 }, allow_short: false, fee_bps: 10, slippage_bps: 2 };
  const apiRes = await (await post(`${BASE}/api/v1/backtest`, body)).json();
  const ref = jsBacktest(hb.filter((b) => b.t <= apiRes.data.last_t).slice(-apiRes.data.bars), 9, 21, 10, 2);
  check("backtest: the engine matches an independent JavaScript run (return and trade count)", Math.abs(apiRes.metrics.total_return - ref.total_return) < 1e-9 && apiRes.metrics.trades === ref.trades, `engine ${apiRes.metrics.total_return.toFixed(6)} / ${apiRes.metrics.trades} vs js ${ref.total_return.toFixed(6)} / ${ref.trades}`);
  const free = await (await post(`${BASE}/api/v1/backtest`, { ...body, fee_bps: 0, slippage_bps: 0 })).json();
  check("backtest: costs reduce the result", free.metrics.total_return > apiRes.metrics.total_return);
  await page.goto(`${BASE}/backtest`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('select option[value="ema_cross"]', { state: "attached" });
  await page.locator("label:has(> span:text-is('Timeframe')) select").first().selectOption("1h"); // the replay panel below has its own
  await page.locator("label:has(> span:text-is('Bars of history')) input").first().fill("1500");
  await page.getByLabel(/Walk-forward/).uncheck();
  await page.getByRole("button", { name: "Run backtest" }).click();
  await page.waitForSelector(".bt-chart", { timeout: 60000 });
  const bt1 = await page.locator(".bt-out").innerText();
  const uiRet = Number(/Total return\s+(-?\d+\.\d)%/.exec(bt1)?.[1]);
  check("backtest page: shows the chart, costs and next-open execution", /next bar open/.test(bt1) && /Fees 10 bp/.test(bt1) && (await page.locator("svg.bt-chart title").count()) === 1);
  check("backtest page: the displayed total return equals the engine's", Math.abs(uiRet - apiRes.metrics.total_return * 100) < 0.06, `${uiRet}% vs ${(apiRes.metrics.total_return * 100).toFixed(2)}%`);
  await page.getByLabel(/Walk-forward/).check();
  await page.getByRole("button", { name: "Run backtest" }).click();
  await page.waitForSelector(".bt-out h3:has-text('Folds')", { timeout: 90000 });
  const bt2 = await page.locator(".bt-out").innerText();
  check("walk-forward page: folds table, out-of-sample label and chosen settings", /out of sample/i.test(bt2) && /Settings chosen on train/i.test(bt2) && /fast \d+/.test(bt2));
  await page.screenshot({ path: path.join(OUT, "phase7-backtest.png"), fullPage: true });

  // ---- 5. alerts -----------------------------------------------------------------------------------------
  const sw = await fetch(`${BASE}/sw.js`);
  check("the push service worker is served", sw.status === 200 && /javascript/.test(sw.headers.get("content-type") ?? "") && /showNotification/.test(await sw.text()));
  const lastEventId = (await j(`${API}/api/v1/alerts/events?limit=1`)).events[0]?.id ?? 0;
  await page.goto(`${BASE}/alerts`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#new-title");
  const last = bars[bars.length - 1].c;
  // Price at or above a level the market is already past: fires on the first evaluation.
  await page.getByLabel("Condition").selectOption("price");
  await page.locator("label:has(> span:text-is('Level')) input").fill(String(Math.floor(last * 0.99)));
  await page.getByRole("button", { name: "Create alert" }).click();
  await page.waitForSelector("table.ai-table:has-text('price at or above')");
  // One of each other kind, left to watch.
  for (const [kind, extra] of [["indicator_cross", async () => {}], ["pattern", async () => {}], ["wave_invalidation", async () => {}], ["verdict_change", async () => {}]]) {
    await page.getByLabel("Condition").selectOption(kind);
    await extra();
    await page.getByRole("button", { name: "Create alert" }).click();
    await page.waitForTimeout(300);
  }
  const rulesText = await page.locator("#rules-title").locator("xpath=..").innerText();
  check("all five alert kinds can be created", /price at or above/.test(rulesText) && /RSI 14 crosses/.test(rulesText) && /new any event/.test(rulesText) && /wave count invalidated/.test(rulesText) && /engine-only verdict/.test(rulesText));
  const apiRules = (await j(`${API}/api/v1/alerts/rules`)).rules;
  check("rules are stored with validated parameters", apiRules.length === 5 && apiRules.find((r) => r.kind === "indicator_cross").params.period === 14);
  const t0 = Date.now();
  let fired = null;
  while (Date.now() - t0 < 90_000 && !fired) {
    fired = (await j(`${API}/api/v1/alerts/events`)).events.find((e) => e.kind === "price" && e.id > lastEventId);
    if (!fired) await new Promise((r) => setTimeout(r, 2000));
  }
  check("the web server evaluated the price rule and it fired", Boolean(fired), fired ? `after ${Math.round((Date.now() - t0) / 1000)} s` : "no event in 90 s");
  check("the fired alert carries the market, title and last price", fired?.symbol === "BTC/USDT" && /reached/.test(fired?.title ?? "") && fired?.price > 0);
  // Give the loop one more pass so the other rules have saved their baselines.
  await new Promise((r) => setTimeout(r, 35_000));
  const after2 = (await j(`${API}/api/v1/alerts/rules`)).rules;
  const priceRule = after2.find((r) => r.kind === "price");
  check("a fire-once rule turned itself off and counted the fire", priceRule?.enabled === false && priceRule?.fired_count === 1);
  check("the other four rules were evaluated and recorded their state (a fire-once rule that fired is allowed to be off)", after2.filter((r) => r.kind !== "price").every((r) => Object.keys(r.state).length > 0), after2.map((r) => `${r.kind}:${Object.keys(r.state).join("/")}`).join(" "));
  // The header notices it.
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".alert-link");
  check("in-app: the header link exists on every page", (await page.locator(".alert-link").count()) === 1);
  await page.evaluate((id) => localStorage.setItem("ia.alerts.seen", String(id - 1)), fired.id);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".alert-count", { timeout: 30000 });
  check("in-app: the header shows an unread count and announces the alert", Number(await page.locator(".alert-count").innerText()) >= 1 && (await page.locator(".alert-toast").innerText()).length > 10);
  await page.goto(`${BASE}/alerts`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".al-events li");
  check("the Alerts page lists it with delivery details and clears the unread count", /reached/.test(await page.locator(".al-events").innerText()) && /Telegram off/.test(await page.locator(".al-events").innerText()));
  check("Telegram is shown as not configured, with the setting names", /not configured/.test(await page.locator(".al-channels").innerText()));
  // Test button: no subscribed browser yet.
  await page.getByRole("button", { name: "Send test alert" }).click();
  await page.waitForSelector("[role=status]:has-text('Test sent')");
  check("Send test alert reports what each channel did", /Browser push: .*Telegram: off/.test(await page.locator("[role=status]:has-text('Test sent')").innerText()));
  const errorsBeforePush = errors.length;
  // Browser push: try for real. The outcome depends on whether this browser can reach its push service.
  await page.getByRole("button", { name: "Turn on" }).first().click().catch(() => {});
  await page.waitForTimeout(6000);
  const st = await j(`${API}/api/v1/alerts/status`);
  const pushMsg = await page.locator(".vd-error, [role=status]").allInnerTexts();
  console.log(`NOTE  browser push subscription in headless Edge: ${st.push_subscriptions > 0 ? `subscribed (${st.push_subscriptions})` : `not created (${pushMsg.join(" | ").slice(0, 160)})`}`);
  if (st.push_subscriptions > 0) {
    const t = await (await post(`${API}/api/v1/alerts/test`, {})).json();
    console.log(`NOTE  test notification to the real subscription: ${JSON.stringify(t.delivered.push)}`);
  }
  errors.splice(errorsBeforePush); // headless Edge refuses push registration; that is the NOTE above, not a page bug
  await page.screenshot({ path: path.join(OUT, "phase7-alerts.png"), fullPage: true });

  // ---- 6. safety -----------------------------------------------------------------------------------------
  const evil = { origin: "https://evil.example" };
  const rid = after2[0].id;
  check("the browser cannot report a fired alert or set rule state through the web proxy", (await post(`${BASE}/api/v1/alerts/fired`, { rule_id: rid, title: "x", body: "y" })).status === 404 && [404, 405].includes((await fetch(`${BASE}/api/v1/alerts/rules/${rid}/state`, { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })).status));
  check("a foreign Origin cannot create, delete or fire alerts, resolve the ledger or run a backtest", (await post(`${API}/api/v1/alerts/rules`, { kind: "price", venue: "binance", symbol: "BTC/USDT", timeframe: "1m", params: { op: "above", level: 1 } }, evil)).status === 403 && (await post(`${BASE}/api/v1/alerts/rules`, {}, evil)).status === 403 && (await post(`${API}/api/v1/alerts/fired`, { rule_id: rid, title: "x", body: "y" }, evil)).status === 403 && (await post(`${BASE}/api/v1/ledger/resolve`, {}, evil)).status === 403);
  check("push subscriptions to non-browser endpoints are refused", (await post(`${API}/api/v1/alerts/push/subscribe`, { endpoint: "https://169.254.169.254/x", keys: { p256dh: "x", auth: "y" } })).status === 422);
  check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 200));
} finally {
  // Remove the verdicts and ledger rows this run seeded, so they never count towards real calibration.
  const clean = [
    "import sqlite3",
    "for f, q in (('/data/ai.sqlite', \"DELETE FROM verdicts WHERE id LIKE 'e2e-%'\"), ('/data/ledger.sqlite', \"DELETE FROM ledger WHERE verdict_id LIKE 'e2e-%'\")):",
    "    c = sqlite3.connect(f); c.execute(q); c.commit()",
  ].join("\n");
  try {
    execFileSync("docker", ["exec", "-i", "insightaxis-api-1", "python", "-"], { input: clean, stdio: ["pipe", "ignore", "ignore"] });  } catch {
    console.log("NOTE  could not remove the e2e seed verdicts from the data volume");
  }
  for (const r of (await j(`${API}/api/v1/alerts/rules`).catch(() => ({ rules: [] }))).rules) await fetch(`${API}/api/v1/alerts/rules/${r.id}`, { method: "DELETE" }).catch(() => {});
  await browser.close();
  fs.writeFileSync(path.join(OUT, "phase7-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
