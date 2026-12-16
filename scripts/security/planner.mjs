// No real analysis. Observe the request locally and return a synthetic refusal.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const port = process.argv[2] ?? "3000";
assert.match(port, /^[0-9]{1,5}$/);
const origin = "http://127.0.0.1:" + port;
const browser = await chromium.launch({
  headless: true,
  channel: process.platform === "win32" ? "msedge" : undefined,
  args: ["--disable-gpu", "--disable-background-networking", "--renderer-process-limit=2"],
});
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(120000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/analyze") {
      return route.fulfill({ status: 422, json: { detail: "Fixture refusal" } });
    }
    return route.continue();
  });
  const response = await page.goto(origin + "/planner", { waitUntil: "domcontentloaded", timeout: 120000 });
  assert.equal(response?.status(), 200);
  // Wait for a client-side interaction in this fresh, empty browser context.
  // The server-rendered controls can be visible before React is listening.
  await page.waitForFunction(() => {
    const section = document.querySelector('[aria-label="Browser paper journal"]');
    if (!section) return false;
    if (section.textContent.includes("No saved plans.")) return true;
    section.querySelector("button")?.click();
    return false;
  }, undefined, { polling: 500 });
  const form = page.locator("fieldset.planner-fields");
  assert.equal(await form.evaluate(element => element.form === null), true);
  assert.equal(await form.locator("[name]").count(), 0);
  await form.locator("#planner-market").selectOption({ index: 1 });
  const selected = await form.locator("#planner-market").inputValue();
  await form.locator("#planner-timeframe").selectOption("1h");
  const [request] = await Promise.all([
    page.waitForRequest(origin + "/api/analyze"),
    form.locator("button[type=button]").click(),
  ]);
  const payload = request.postDataJSON();
  assert.ok(request.method() === "POST" && payload.timeframe === "1h" && payload.symbol === selected);
  await page.getByText("Fixture refusal").waitFor();
  assert.ok(page.url() === origin + "/planner");
  console.log("Planner submitted the selected controls without URL parameters");
} finally {
  await browser.close();
}
