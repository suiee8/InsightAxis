import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const base = process.env.IA_ACCEPTANCE_URL ?? "http://127.0.0.1:18130";
const target = process.argv[2];
assert.ok(target, "Pass the output directory for real-data browser evidence.");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const routes = [
  ["dashboard", "/", "Dashboard evidence"],
  ["atlas", "/atlas", "Atlas evidence"],
  ["analyze", "/", "Analyze evidence"],
  ["collection", "/collection", "Collection evidence"],
  ["backtest", "/backtest", "Backtest evidence"],
  ["ai-models", "/settings/ai", "Engine evidence for model writeups"],
  ["evidence", "/evidence", "Replayed and forward evidence"],
  ["data-health", "/data-health", null],
];
const rows = [];
const byScope = new URLSearchParams({ venue: "binance", symbol: "BTC/USDT", timeframe: "4h" });

try {
  await mkdir(target, { recursive: true });
  const stats = await fetch(`${base}/api/v1/evidence/stats?${byScope}`).then((r) => r.json());
  assert.ok(stats.replay_id && stats.replay_provenance.archive_receipt_sha256, "Expected a verified stored replay");
  const health = await fetch(`${base}/api/v1/evidence/health`).then((r) => r.json());
  assert.ok(health.status === "available" && health.series.length > 0, "Expected stored Binance archive coverage");
  for (const [name, path, heading] of routes) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await context.route("**/*", (request) => request.request().url().startsWith(base + "/") ? request.continue() : request.abort());
    await context.routeWebSocket("**/*", (ws) => ws.close());
    const page = await context.newPage();
    const start = performance.now();
    const response = await page.goto(base + path, { waitUntil: "domcontentloaded" });
    const domMs = Math.round(performance.now() - start);
    assert.equal(response.status(), 200);
    if (heading) {
      const panel = page.getByRole("region", { name: heading });
      const count = panel.getByTestId("replay-count");
      await count.waitFor({ timeout: 10_000 });
      assert.equal(await count.textContent(), `${stats.replay.resolved} resolved out-of-sample trades · ${stats.replay.decisions} decisions`);
      assert.equal(
        await panel.getByTestId("paper-clock").textContent(),
        `Forward clock · ${stats.paper.resolved} of ${stats.tracking.forward_target} live trades resolved · ${stats.paper.open} open.`,
      );
      if (stats.replay.resolved < stats.min_sharpe_trades) {
        assert.equal(await panel.getByText(`${stats.replay.resolved} of ${stats.min_sharpe_trades} trades collected.`, { exact: false }).count(), 1);
      }
    } else {
      const count = page.getByTestId("archive-count");
      await count.waitFor({ timeout: 10_000 });
      assert.match(await count.textContent(), new RegExp(`^${health.series.length} stored series`));
    }
    const readyMs = Math.round(performance.now() - start);
    if (name === "evidence") {
      const selector = page.getByLabel("Archive market");
      await selector.selectOption("ETH/USDT:USDT");
      const eth = await fetch(`${base}/api/v1/evidence/stats?${new URLSearchParams({ venue: "binance", symbol: "ETH/USDT:USDT", timeframe: "4h" })}`).then((r) => r.json());
      await page.getByTestId("replay-count").filter({ hasText: `${eth.replay.resolved} resolved out-of-sample trades · ${eth.replay.decisions} decisions` }).waitFor({ timeout: 10_000 });
      await selector.selectOption("");
      await page.getByText(`${stats.replay.resolved} resolved out-of-sample trades · ${stats.replay.decisions} decisions`, { exact: true }).waitFor();
    }
    const screenshot = join(target, name + ".png");
    if (name === "analyze") {
      await page.locator(".verdict").screenshot({ path: screenshot, animations: "disabled" });
    } else {
      await page.screenshot({ path: screenshot, fullPage: true, animations: "disabled" });
    }
    rows.push({ name, path, dom_ms: domMs, ready_ms: readyMs, passed_2s: readyMs < 2000, screenshot: name + ".png" });
    console.log(`${name} ${domMs}ms DOM · ${readyMs}ms data visible`);
    await context.close();
  }
  await writeFile(join(target, "browser-timings.json"), JSON.stringify(rows, null, 2) + "\n");
  console.log("test_real_evidence_pages_use_shared_stats_contract passed");
  assert.ok(rows.every((row) => row.passed_2s), "At least one real-data page exceeded two seconds.");
} finally {
  await browser.close();
}
