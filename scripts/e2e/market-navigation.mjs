// Run against a production web build. The venue gate is delayed deliberately to exercise
// the transition; market history still comes from the configured API.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: process.env.IA_BROWSER ?? "msedge" });
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 860 } });
    const page = await context.newPage();
    const errors = [], resources = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => resources.push(request.url()));
    const nav = (name) => page.locator("nav.navigation").getByRole("link", { name, exact: true });
    await page.goto(base);
    await nav("Atlas").click();
    const poster = page.locator(".bull-stage img");
    await poster.waitFor();
    await poster.evaluate((img) => img.decode());
    assert.equal(await page.locator(".atlas-market").count(), 4);
    assert.equal(await page.locator(".bull-canvas").count(), 0);
    assert.equal(resources.some((url) => url.endsWith(".glb")), false);
    const explore = page.getByRole("button", { name: "Explore in 3D" });
    await explore.click();
    await page.locator('.bull-stage[data-model-ready="true"], .bull-view:has-text("Retry 3D")').waitFor();
    if (await page.getByRole("button", { name: "Close 3D" }).count()) {
      await page.getByRole("button", { name: "Close 3D" }).click();
    }
    await nav("Dashboard").click();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/v1/evidence/live-venues", async (route) => {
      await gate;
      await route.fulfill({ json: { venues: ["binance"] } });
    });
    await page.getByRole("link", { name: "Open Trading" }).click();
    const chart = page.locator(".chart-host").first();
    await chart.waitFor();
    await chart.evaluate((element) => { element.dataset.navigationTest = "mounted"; });
    await page.getByRole("status").filter({ hasText: "Connecting to" }).waitFor();
    assert.equal(resources.some((url) => url.includes("view=reference")), false);
    release();
    await page.waitForFunction(() => (window.__insightaxis?.bars() ?? 0) > 0 || document.querySelector(".chart-overlay [role=alert]"));
    assert.equal(await chart.getAttribute("data-navigation-test"), "mounted");
    const bars = await page.evaluate(() => window.__insightaxis?.bars() ?? 0);
    if (process.env.IA_REQUIRE_HISTORY === "1") assert.ok(bars > 0, "Expected real candles from the configured API");
    await page.locator("summary").filter({ hasText: "Reference tools" }).click();
    await page.getByRole("heading", { name: "Reference tools", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await nav("Dashboard").click();
    await page.unroute("**/api/v1/evidence/live-venues");
    await page.route("**/api/v1/evidence/live-venues", (route) => route.fulfill({ json: { venues: [] } }));
    await nav("Trading").click();
    await page.getByRole("status").filter({ hasText: "Live chart disabled" }).waitFor();
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px · stable chart host · ${bars} bars · disabled venue · on-demand reference tools and bull`);
    await context.close();
  }
} finally {
  await browser.close();
}
