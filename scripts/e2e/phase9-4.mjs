// Phase 9.4 end-to-end checks against the Docker stack: replay of the engine-only verdict from the Backtest page,
// the in-sample / out-of-sample report, the ledger calibration curve and breakdown, and the verdict card's
// replayed-history block.
//   node scripts/e2e/phase9-4.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = path.resolve("artifacts/e2e");
fs.mkdirSync(OUT, { recursive: true });
const report = { checks: [], measured: {} };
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
const requests = [];
page.on("request", (r) => requests.push(r.url()));

try {
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.removeItem("ia.dashboard.v1"));
  await page.goto(`${BASE}/backtest`, { waitUntil: "domcontentloaded" });
  const panel = page.locator('section[aria-labelledby="replay-title"]');
  await panel.waitFor({ timeout: 60000 });
  check("the Backtest page has the replay panel and says it is engine-only", /engine-only verdict \(no model\)/.test(await panel.innerText()));
  await panel.locator("select").first().selectOption("1h");
  await panel.locator("input").first().fill("2000");

  // ---- run one replay: BTC/USDT 1h, 2000 bars ----------------------------------------------------------------
  const t0 = Date.now();
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/replay"), { timeout: 300000 });
  await panel.getByRole("button", { name: "Run replay" }).click();
  const res = await resp;
  const run = await res.json();
  const wall = Date.now() - t0;
  check("the replay finishes", res.ok(), res.ok() ? "" : JSON.stringify(run).slice(0, 200));
  const dec = run.summary?.in?.decisions?.decisions + run.summary?.out?.decisions?.decisions;
  report.measured = { bars: run.bars, decisions: dec, decide_ms: run.decide_ms, ms_per_decision: run.decide_ms / dec, wall_ms: wall };
  console.log(`NOTE  ${run.bars} bars, ${dec} decisions, decide ${run.decide_ms} ms (${(run.decide_ms / dec).toFixed(1)} ms per decision), wall ${wall} ms`);
  const s = run.summary;
  check("the run used each higher timeframe's own history", run.mtf_source === "own" && run.higher.length === 2, run.higher.map((h) => `${h.timeframe}:${h.bars}`).join(" "));
  // Every higher timeframe must have at least 60 complete bars before the first decision (the table's own minimum).
  check("4H and 1D history reaches back far enough that both count from the first decision", run.higher.every((h) => h.first !== null && h.first + 60 * ({ "1d": 86_400_000, "4h": 14_400_000 }[h.timeframe]) <= s.first), run.higher.map((h) => `${h.timeframe} from ${new Date(h.first).toISOString().slice(0, 10)}`).join(", "));
  check("the run is labelled replayed", s.label === "replayed");
  check("decisions are made from bar 120 on every bar", dec === run.bars - 119, `${dec} of ${run.bars}`);
  check("costs are recorded with the run", s.costs.fee_bps_per_side === 10 && s.costs.slippage_bps_per_side === 2);
  check("the engine fingerprint is 16 hex characters", /^[0-9a-f]{16}$/.test(s.engine.fingerprint), s.engine.fingerprint);
  const span = s.last - s.first;
  check("the split puts the newest 30% of the decision span out of sample", Math.abs(s.split_at - (s.first + 0.7 * span)) <= span * 0.01);
  const ok = (seg) => seg.trades === Object.values(seg.outcomes).reduce((a, b) => a + b, 0) && seg.overall.n === seg.trades;
  check("each segment's trade count matches its outcomes and overall n", ok(s.in) && ok(s.out), `in ${s.in.trades}, out ${s.out.trades}`);
  const groups = [s.in, s.out].flatMap((seg) => [seg.by_setup, seg.by_side, seg.by_band, seg.by_pattern, seg.by_wave_type].flatMap((g) => Object.values(g)));
  check("every group under 30 trades says insufficient data and gives no rate", groups.every((g) => (g.n < 30 ? g.status === "insufficient data" && g.win_rate === undefined : g.status === "ok")));
  check("costs lower R: the mean cost per trade is positive", (s.in.trades === 0 || s.in.mean_cost_r > 0) && (s.out.trades === 0 || s.out.mean_cost_r > 0), `${s.in.mean_cost_r} / ${s.out.mean_cost_r}`);

  const out = panel.locator(".rp-out");
  await out.waitFor({ timeout: 30000 });
  const text = await out.innerText();
  check("the page shows the Replayed label", (await out.locator(".badge").textContent()).trim() === "Replayed");
  check("in sample and out of sample are separate sections", (await out.locator('section[aria-label="Out of sample (newest 30%)"]').count()) === 1 && (await out.locator('section[aria-label="In sample (oldest 70%)"]').count()) === 1);
  check("the page shows n for results", /n=\d+/.test(text));
  check("the page shows fees, slippage and the engine fingerprint", text.includes("10 bp fee") && text.includes("2 bp slippage") && text.includes(s.engine.fingerprint));
  if (groups.some((g) => g.n > 0 && g.n < 30)) check("small groups show insufficient data on the page", /insufficient data \(n=\d+, needs 30\)/.test(text));
  check("no probability wording on the replay page", !/probab|odds\b|chance/i.test(await panel.innerText()));
  console.log(`NOTE  in sample: ${s.in.trades} trades, overall ${JSON.stringify(s.in.overall)}`);
  console.log(`NOTE  out of sample: ${s.out.trades} trades, overall ${JSON.stringify(s.out.overall)}`);
  report.measured.in = s.in.overall;
  report.measured.out = s.out.overall;
  report.measured.trades = { in: s.in.trades, out: s.out.trades, open_at_end: s.open_at_end };
  await page.screenshot({ path: path.join(OUT, "phase9-4-replay.png"), fullPage: true });

  // ---- the browser cannot write replay runs ------------------------------------------------------------------
  const before = errors.length;
  const direct = await page.evaluate(async () => {
    const r = await fetch("/api/v1/replay/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", decisions: [] }) });
    return r.status;
  });
  errors.splice(before); // the refused POST above logs its own 404
  check("the browser cannot POST replay runs through the proxy", direct >= 400 && direct !== 422, `HTTP ${direct}`);
  const stats = await page.evaluate(async () => (await fetch("/api/v1/replay/stats?venue=binance&symbol=BTC%2FUSDT&timeframe=1h&setup=none&score=50")).json());
  check("the stats endpoint reports the stored run", stats.available === true && stats.fingerprint === s.engine.fingerprint);

  // ---- ledger: curve and breakdown -------------------------------------------------------------------------
  await page.goto(`${BASE}/collection`, { waitUntil: "domcontentloaded" });
  const cv = page.locator('ol.cv[aria-label="Win rate by confidence score band"]');
  await cv.waitFor({ timeout: 60000 });
  const bands = await cv.locator(".cv-band").allInnerTexts();
  check("the calibration curve has five bands", bands.join(",") === "0-20,20-40,40-60,60-80,80-100", bands.join(","));
  const curveText = await page.locator('section[aria-labelledby="curve-title"]').innerText();
  check("the curve says it does not claim 70 means 70%", /does not claim that a score of 70 wins 70% of the time/.test(curveText));
  const bd = page.locator('section[aria-labelledby="bd-title"]');
  for (const by of ["setup", "pattern", "wave_type", "band", "side", "asset"]) {
    const r = page.waitForResponse((x) => x.url().includes(`/api/v1/ledger/breakdown?by=${by}`), { timeout: 20000 }).catch(() => null);
    await bd.locator("select").selectOption(by);
    const rr = by === "setup" ? true : await r;
    if (by !== "setup") check(`the ledger breakdown by ${by} loads`, rr && rr.ok(), rr ? `HTTP ${rr.status()}` : "no response");
  }
  check("live and replayed results are kept apart on the ledger", /Replayed history is kept apart/.test(await bd.innerText()));

  // ---- verdict card: replayed history ------------------------------------------------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 100, null, { timeout: 90000 });
  await page.getByRole("button", { name: "1h", exact: true }).click();
  await page.waitForFunction(() => (window.__insightaxis.loaded() ?? "").startsWith("binance:BTC/USDT:1h"), null, { timeout: 90000 });
  await page.waitForTimeout(800);
  const ar = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 180000 });
  await page.locator(".vd-run").click();
  const v = await (await ar).json();
  await page.waitForSelector(".vd-replay", { timeout: 60000 });
  const rb = await page.locator(".vd-replay").innerText();
  check("the verdict has a setup label", typeof v.setup === "string" && v.setup.length > 0, v.setup);
  check("the verdict carries replayed stats from the stored run", v.replayStats?.available === true && v.replayStats.engineMatches === true);
  check("the verdict card shows replayed history with n or insufficient data", /Replayed history/i.test(rb) && /(n=\d+|insufficient data|no trades)/.test(rb), rb.replace(/\s+/g, " ").slice(0, 160));
  const o = v.replayStats?.out?.overall;
  const wantWarn = Boolean(o && o.n >= 30 && typeof o.mean_r === "number" && o.mean_r <= 0) || [v.replayStats?.out?.setup, v.replayStats?.out?.band].some((g) => g && g.n >= 30 && typeof g.mean_r === "number" && g.mean_r <= 0);
  const warnShown = await page.locator('[data-testid="replay-warning"]').count();
  check("the verdict card warns exactly when an out-of-sample line has n>=30 and mean R <= 0", (warnShown === 1) === wantWarn && (!wantWarn || /negative expectancy after costs in replay/.test(await page.locator('[data-testid="replay-warning"]').innerText())), `warning ${warnShown ? "shown" : "absent"}; out n=${o?.n} mean ${o?.mean_r?.toFixed?.(2)}`);
  check("the verdict card's replay block is out of sample with in sample shown apart", /out of sample/i.test(rb) && /In sample, for comparison/i.test(rb));
  await page.screenshot({ path: path.join(OUT, "phase9-4-verdict.png"), fullPage: true });

  check("no request from the browser went to a model provider during the replay", !requests.some((u) => /openai|anthropic|groq|openrouter|googleapis|mistral|together|cerebras|huggingface/i.test(u)));
  check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 200));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, "phase9-4-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
