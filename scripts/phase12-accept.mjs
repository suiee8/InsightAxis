/** Capture the local read-only Phase 12 acceptance after the batch has materialized. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const base = "http://127.0.0.1:3011";
const output = path.resolve(import.meta.dirname, "../data/phase12/screenshots");
const deadline = Date.now() + 900_000;
let data;
for (;;) {
  const response = await fetch(`${base}/api/phase12`);
  assert.equal(response.status, 200);
  data = await response.json();
  if (data.batch?.state === "finished" && data.index?.replays.length === data.batch.jobs.length) break;
  if (data.batch?.state === "finished") {
    assert.ok(data.batch.jobs.every((scope) => scope.status !== "failed"), "The replay batch contains failures.");
  }
  assert.ok(Date.now() < deadline, "The saved replay index did not reach the complete batch.");
  await delay(4000);
}
assert.equal(data.index.contract, 1);
assert.ok(data.index.pools["4h"] && data.index.pools["1d"], "Both matched pools must be available.");
assert.equal(data.index.benchmarks.length, 21);
const defaultScope = data.index.replays.find((scope) => scope.symbol === "BTC/USDT" && scope.timeframe === "4h");
assert.ok(defaultScope, "The default BTC 4h receipt must be materialized.");

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.name));
  await page.route("**/*", (route) => {
    const request = route.request();
    return request.method() === "GET" && new URL(request.url()).origin === base ? route.continue() : route.abort();
  });
  await page.routeWebSocket(/^wss?:/, (socket) => socket.close());
  const report = {};
  let start = performance.now();
  assert.equal((await page.goto(`${base}/collection`, { waitUntil: "domcontentloaded" })).status(), 200);
  await page.getByRole("region", { name: "Recorded trades" }).locator("tbody tr").first().waitFor();
  report.collection_ms = Math.round(performance.now() - start);
  assert.equal(await page.getByText(`n = ${defaultScope.n.toLocaleString()}`, { exact: true }).count(), 1);
  assert.equal(await page.getByText("Unvalidated: paper trading only", { exact: false }).count(), 1);
  const firstTrade = page.getByRole("region", { name: "Recorded trades" }).locator("tbody tr").first();
  assert.equal(await firstTrade.locator(".phase12-cell").count(), 2);
  await firstTrade.getByRole("button", { name: "Details" }).click();
  await page.getByRole("region", { name: "Trade record detail" }).waitFor();
  await page.getByRole("button", { name: "Close details" }).click();
  await page.screenshot({ path: path.join(output, "collection.png"), fullPage: true, animations: "disabled" });

  await page.getByRole("button", { name: /^Live paper/ }).click();
  await page.getByRole("heading", { name: "Live paper observations" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: /replay$/ }).count(), 0);
  assert.equal(await page.getByText(`n = ${data.index.paper.n.toLocaleString()}`, { exact: true }).count(), 1);
  const live = await (await fetch(`${base}/api/phase12?scope=paper`)).json();
  assert.equal(live.meta.source, "Live paper");
  const replay = await (await fetch(`${base}/api/phase12?scope=${data.index.replays[0].id}`)).json();
  assert.equal(replay.meta.source, "Replayed");
  assert.ok(replay.trades.every((row) => row.exit_ts <= 1740787200000));
  assert.ok(live.trades.every((row) => row.created_at >= 1767225600000));

  start = performance.now();
  assert.equal((await page.goto(`${base}/evidence`, { waitUntil: "domcontentloaded" })).status(), 200);
  await page.getByRole("region", { name: "Stored replay" }).getByRole("img", { name: /^Cumulative net R/ }).waitFor();
  const benchmarks = page.getByRole("region", { name: "Selected Phase 10 benchmarks" });
  await benchmarks.locator("tbody tr").first().waitFor();
  await page.getByText(/market scopes.*non-overlapping blocks/).waitFor();
  report.evidence_ms = Math.round(performance.now() - start);
  for (const family of ["B1", "B2"]) {
    const highest = data.index.benchmarks.filter((row) => row.id.startsWith(`${family}-`))
      .sort((a, b) => b.net_return - a.net_return)[0];
    assert.equal(await benchmarks.getByText(highest.id, { exact: false }).count(), 1);
  }
  await page.getByRole("heading", { name: "No configuration shows a validated edge" }).waitFor();
  await page.getByRole("region", { name: "Matching live paper" }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Stored replay" }).getByText(`n = ${defaultScope.n.toLocaleString()}`, { exact: true }).count(), 1);
  assert.equal(await page.locator(".wordmark > span").textContent(), "InsightAxis");
  await page.screenshot({ path: path.join(output, "evidence.png"), fullPage: true, animations: "disabled" });
  await page.getByRole("link", { name: "All 21 registered configurations" }).click();
  assert.equal(await page.getByRole("region", { name: "Published Phase 10 A1 validation results" }).locator("tbody tr").count(), 21);
  assert.deepEqual(faults, []);
  report.replay_scopes = data.index.replays.length;
  report.benchmark_rows = data.index.benchmarks.length;
  await writeFile(path.join(output, "acceptance.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify(report));
  assert.ok(report.collection_ms < 2000 && report.evidence_ms < 2000, "A precomputed page exceeded two seconds.");
} finally {
  await browser.close();
}
