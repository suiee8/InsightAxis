/** Capture Phase 12b after the replay and exchange snapshots have materialized. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const base = "http://127.0.0.1:3011";
const chartApi = "http://localhost:8012";
const safeLiveStart = Date.UTC(2026, 0, 1);
const output = path.resolve(import.meta.dirname, "../data/phase12/screenshots/phase12b");
const deadline = Date.now() + 900_000;
let data;
for (;;) {
  const response = await fetch(`${base}/api/phase12`);
  assert.equal(response.status, 200);
  data = await response.json();
  if (data.batch?.state === "finished" && data.index?.replays.length === data.batch.jobs.length
      && data.index.pools["4h"]?.replay_metrics && data.index.forward_eligibility) break;
  if (data.batch?.state === "finished") {
    assert.ok(data.batch.jobs.every((scope) => scope.status !== "failed"), "The replay batch contains failures.");
  }
  assert.ok(Date.now() < deadline, "The saved replay index did not reach the complete batch.");
  await delay(4000);
}
assert.equal(data.index.contract, 1);
assert.ok(data.index.pools["4h"] && data.index.pools["1d"], "Both matched pools must be available.");
assert.equal(data.index.benchmarks.length, 21);
const reference = await (await fetch(`${base}/api/phase12?view=reference`)).json();
assert.ok(reference.rows.length && reference.risk_model);
const defaultScope = data.index.replays.find((scope) => scope.symbol === "BTC/USDT" && scope.timeframe === "4h");
assert.ok(defaultScope, "The default BTC 4h receipt must be materialized.");

async function readiness(page, route, selectors) {
  const response = await page.goto(base + route, { waitUntil: "domcontentloaded" });
  assert.equal(response.status(), 200);
  const visible = await page.waitForFunction((targets) => {
    const ready = targets.every((target) => document.querySelector(target)?.getClientRects().length);
    return ready && performance.now();
  }, selectors);
  return Math.round(await visible.jsonValue());
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const faults = [];
  let step = "Collection";
  page.on("pageerror", (error) => faults.push(`${step}: ${error.message}`));
  await page.route((url) => url.origin !== base || url.pathname.startsWith("/api/"), (route) => {
    const request = route.request();
    const url = new URL(request.url());
    let safeRead = url.origin === base && (url.pathname === "/api/phase12" || url.pathname === "/api/v1/alerts/events");
    if (url.origin === chartApi && step === "Dashboard") {
      if (["/api/v1/time", "/api/v1/instrument"].includes(url.pathname)) safeRead = true;
      if (url.pathname === "/api/v1/candles" && url.searchParams.get("timeframe") === "1m"
          && url.searchParams.get("venue") === "binance" && url.searchParams.get("symbol") === "BTC/USDT"
          && !["pre_holdout", "full_window", "paper_live"].some((flag) => url.searchParams.has(flag))) {
        const limit = Number(url.searchParams.get("limit"));
        const end = Number(url.searchParams.get("end") ?? Date.now());
        const since = Number(url.searchParams.get("since") ?? end - (limit + 1) * 60_000);
        safeRead = Number.isSafeInteger(limit) && limit > 0 && since >= safeLiveStart;
      }
    }
    return request.method() === "GET" && safeRead ? route.continue() : route.abort();
  });
  await page.routeWebSocket(/^wss?:/, (socket) => socket.close());
  const report = {};
  report.collection_ms = await readiness(page, "/collection", ['[aria-label="Recorded trades"] tbody tr']);
  assert.equal(await page.getByText(`n = ${defaultScope.n.toLocaleString()}`, { exact: true }).count(), 1);
  assert.equal(await page.getByText("Unvalidated: paper trading only", { exact: false }).count(), 1);
  const tradeTable = page.getByRole("region", { name: "Recorded trades" });
  assert.equal(await tradeTable.locator("tbody tr").count(), 50);
  assert.equal(await tradeTable.locator("thead th").first().evaluate((cell) => getComputedStyle(cell).position), "sticky");
  assert.ok(await page.getByRole("region", { name: "Confidence calibration" }).isVisible());
  assert.ok(await page.getByRole("region", { name: "Exploratory outcome breakdown" }).isVisible());
  const firstTrade = tradeTable.locator("tbody tr").first();
  assert.equal(await firstTrade.locator(".phase12-cell").count(), 2);
  await firstTrade.getByRole("button", { name: "Details" }).click();
  await page.getByRole("region", { name: "Trade record detail" }).waitFor();
  await page.getByRole("button", { name: "Close details" }).click();
  await page.screenshot({ path: path.join(output, "collection.png"), fullPage: true, animations: "disabled" });
  await page.getByRole("navigation", { name: "Trade pagination" }).getByRole("button", { name: "Next" }).click();
  await page.getByText(/Showing 51–100/).waitFor();
  assert.equal(await tradeTable.locator("tbody tr").count(), 50);
  await tradeTable.getByRole("button", { name: "Net R", exact: true }).click();
  await tradeTable.locator('[aria-sort="ascending"]').waitFor();
  const sorted = await (await fetch(`${base}/api/phase12?scope=${defaultScope.id}&sort=net_r&order=asc`)).json();
  assert.equal(await tradeTable.locator("tbody tr").first().locator("td").nth(8).textContent(), `${sorted.trades[0].net_r.toFixed(2)} R`);

  await page.getByRole("button", { name: /^Live paper/ }).click();
  await page.getByRole("heading", { name: "Live paper observations" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: /replay$/ }).count(), 0);
  assert.ok(await page.getByText(`n = ${data.index.paper.n.toLocaleString()}`, { exact: true }).count());
  const forward = page.getByRole("region", { name: "Which verdicts qualify for the forward clock?" });
  assert.equal(await forward.locator("dd").first().textContent(), String(data.index.forward_eligibility.meta.n));
  const live = await (await fetch(`${base}/api/phase12?scope=paper`)).json();
  assert.equal(live.meta.source, "Live paper");
  const replay = await (await fetch(`${base}/api/phase12?scope=${data.index.replays[0].id}`)).json();
  assert.equal(replay.meta.source, "Replayed");
  assert.ok(replay.trades.every((row) => row.exit_ts <= 1740787200000));
  assert.ok(live.trades.every((row) => row.created_at >= 1767225600000));

  step = "Evidence navigation";
  report.evidence_ms = await readiness(page, "/evidence", ['[aria-label="Cumulative gross and after-cost R"]',
    '[aria-label="Selected Phase 10 benchmarks"] tbody tr', '#replay-heatmap tbody td']);
  await page.getByRole("img", { name: "Cumulative gross and after-cost R" }).waitFor();
  const benchmarks = page.getByRole("region", { name: "Selected Phase 10 benchmarks" });
  await benchmarks.locator("tbody tr").first().waitFor();
  const b0 = data.index.benchmarks.find((item) => item.id === "B0-1d");
  assert.equal(await benchmarks.getByText(`Portfolio of ${b0.portfolio_markets} markets; no per-trade interval`).count(), 1);
  await page.getByText(/market scopes.*non-overlapping blocks/).waitFor();
  for (const family of ["B1", "B2"]) {
    const highest = data.index.benchmarks.filter((row) => row.id.startsWith(`${family}-`))
      .sort((a, b) => b.net_return - a.net_return)[0];
    assert.equal(await benchmarks.getByText(highest.id, { exact: false }).count(), 1);
  }
  await page.getByRole("heading", { name: "No configuration shows a validated edge" }).waitFor();
  await page.getByRole("region", { name: "Matching live paper" }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Stored replay" }).getByText(`n = ${defaultScope.n.toLocaleString()}`, { exact: true }).count(), 1);
  assert.equal(await page.getByRole("region", { name: "Replay heatmap" }).locator("tbody td[data-sign]").count(), data.index.replays.length);
  const meaning = page.getByRole("region", { name: "What this means" });
  assert.equal(await meaning.getByText(/[0-9][0-9,]* resolved trades[.] The mean was/).count(), 3);
  assert.ok((await meaning.textContent()).includes(`${data.index.pools["4h"].positive_assets} of ${data.index.pools["4h"].assets} assets`));
  assert.equal(await page.getByRole("button", { name: "Start default paper watches" }).count(), 1);
  assert.equal(await page.locator(".wordmark > span").textContent(), "InsightAxis");
  step = "Evidence screenshot";
  await page.screenshot({ path: path.join(output, "evidence.png"), fullPage: true, animations: "disabled" });
  step = "Evidence links";
  await page.getByRole("link", { name: "Published benchmarks" }).click();
  assert.equal(new URL(page.url()).hash, "#benchmarks");
  assert.ok(await page.locator("#benchmarks").evaluate((element) => element.getBoundingClientRect().top < innerHeight));
  await page.getByText("Phase 10 A1 results for all 21 configurations").click();
  assert.equal(await page.getByRole("region", { name: "Published Phase 10 A1 validation results" }).locator("tbody tr").count(), 21);
  await page.getByRole("link", { name: "Validation status", exact: true }).click();
  assert.equal(new URL(page.url()).hash, "#validation");

  step = "Dashboard";
  report.dashboard_ms = await readiness(page, "/", ['[aria-label="Market overview"] tbody tr', '[aria-label="Registered baseline states"] tbody tr']);
  const overview = page.getByRole("region", { name: "Market overview", exact: true });
  await overview.locator("tbody tr").first().waitFor();
  const baselines = page.getByRole("region", { name: "Registered baseline states" });
  await baselines.locator("tbody tr").first().waitFor();
  assert.equal(await overview.locator("tbody tr").count(), reference.rows.length);
  assert.equal(await baselines.locator("tbody tr").count(), reference.rows.length);
  const calc = page.getByRole("region", { name: "Risk and cost calculator" });
  await calc.getByLabel("Account equity").waitFor();
  await page.locator(".chart-host .chart-overlay").waitFor({ state: "hidden", timeout: 15_000 });
  await page.screenshot({ path: path.join(output, "dashboard.png"), fullPage: true, animations: "disabled" });
  await calc.getByLabel("Account equity").fill("10000");
  await calc.getByLabel("Entry", { exact: true }).fill("100");
  await calc.getByLabel("Stop", { exact: true }).fill("98");
  await calc.getByLabel("Target", { exact: true }).fill("104");
  assert.equal(await calc.getByRole("region", { name: "Cost and breakeven estimates" }).locator("tbody tr").count(), 3);
  const journal = page.getByRole("region", { name: "Manual trade journal" });
  await journal.getByLabel("Market").fill("Test journal entry");
  await journal.getByLabel("Outcome").selectOption("Stop hit");
  await journal.getByLabel("Realized R").fill("-1");
  await journal.getByLabel("Tags").fill("local verification");
  await journal.getByLabel("Notes").fill("Isolated Playwright browser profile.");
  await journal.getByRole("button", { name: "Save journal entry" }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await journal.getByText("Test journal entry").waitFor();
  assert.equal((await (await fetch(`${base}/api/phase12`)).json()).index.paper.n, data.index.paper.n);
  assert.ok(Array.isArray(data.index.replays) && Array.isArray(data.index.benchmarks));
  report.replay_scopes = Number(data.index.replays.length);
  report.benchmark_rows = Number(data.index.benchmarks.length);
  assert.ok(Object.values(report).every(n => Number.isSafeInteger(n) && n >= 0));
  await writeFile(path.join(output, "acceptance.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify(report));
  assert.deepEqual(faults, []);
  assert.ok([report.collection_ms, report.evidence_ms, report.dashboard_ms].every((ms) => ms < 2000),
    "A precomputed page exceeded two seconds.");
} finally {
  await browser.close();
}
