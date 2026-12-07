/** Browser acceptance against the isolated Phase 11 seed API and production web build. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";
import { chromium } from "playwright-core";

const base = process.env.IA_ACCEPTANCE_WEB ?? "http://127.0.0.1:18130";
const directory = path.resolve(process.env.IA_ACCEPTANCE_OUTPUT ?? "artifacts/phase-11");
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.IA_BROWSER_PATH ?? "/usr/bin/chromium",
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const results = {};
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (error) => errors.push(error.message));
  // All acceptance data comes from the fixture API. No exchange traffic from the browser.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return ["127.0.0.1", "localhost"].includes(url.hostname) ? route.continue() : route.abort();
  });

  for (const [name, route, heading] of [
    ["dashboard", "/trading", "Dashboard evidence"],
    ["collection", "/collection", "Collection evidence"],
    ["backtest", "/backtest", "Backtest evidence"],
    ["ai-models", "/settings/ai", "Engine evidence for model writeups"],
  ]) {
    const before = performance.now();
    const response = await page.goto(base + route, { waitUntil: "domcontentloaded" });
    assert.equal(response.status(), 200);
    const disclosure = page.locator(".workspace-disclosure > summary").filter({ hasText: heading });
    if (await disclosure.count()) await disclosure.click();
    const panel = page.getByRole("region", { name: heading });
    await panel.getByText("34 resolved out-of-sample trades · 100 decisions").waitFor();
    await panel.getByText("3 resolved · 0 open paper positions.").waitFor();
    results[name] = Math.round(performance.now() - before);
    await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true, animations: "disabled" });
  }

  await page.goto(base + "/trading", { waitUntil: "domcontentloaded" });
  const analysis = page.getByRole("button", { name: "Analyze", exact: true });
  const start = performance.now();
  await analysis.click();
  const analyze = page.getByRole("region", { name: "Analyze evidence" });
  await analyze.getByText("34 resolved out-of-sample trades · 100 decisions").waitFor({ timeout: 30000 });
  results["analyze_action"] = Math.round(performance.now() - start);
  await analyze.screenshot({ path: path.join(directory, "analyze.png"), animations: "disabled" });

  const disclosure = page.locator(".workspace-disclosure > summary").filter({ hasText: "Dashboard evidence" });
  if (await disclosure.count()) await disclosure.click();
  const panel = page.getByRole("region", { name: "Dashboard evidence" });
  await panel.getByRole("button", { name: "Start paper logging" }).click();
  await panel.getByText(/Forward clock/).waitFor();
  await panel.getByRole("button", { name: "Pause paper logging" }).click();
  await panel.getByRole("button", { name: "Start paper logging" }).waitFor();

  const market = { venue: "binance", symbol: "ETH/USDT", timeframe: "1d" };
  const qs = new URLSearchParams(market);
  const queued = await page.evaluate(async (m) => {
    const response = await fetch("/api/evidence/replay", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(m),
    });
    return response.status;
  }, market);
  assert.equal(queued, 202);
  let job;
  const deadline = performance.now() + 90_000;
  do {
    const response = await page.request.get(`${base}/api/evidence/replay?${qs}`);
    assert.equal(response.status(), 200);
    job = await response.json();
    if (job.status !== "running") break;
    await setTimeout(500);
  } while (performance.now() < deadline);
  assert.equal(job.status, "done", JSON.stringify(job));
  const stats = await (await page.request.get(`${base}/api/v1/evidence/stats?${qs}`)).json();
  assert.ok(stats.replay_id);
  assert.ok(stats.replay.last_ms < stats.replay_cutoff_ms);
  assert.deepEqual(errors, []);
  await writeFile(path.join(directory, "timings.json"), JSON.stringify(results, null, 2) + "\n");
  console.log(JSON.stringify(results));
  for (const [name, elapsed] of Object.entries(results)) {
    if (name !== "analyze_action") assert.ok(elapsed < 2000, `${name} evidence-ready load took ${elapsed} ms`);
  }
} finally {
  await browser.close();
}
