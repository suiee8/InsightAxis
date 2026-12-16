// No real analysis. Observe the request locally and return a synthetic refusal.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const port = process.argv[2] ?? "3000";
assert.match(port, /^[0-9]{1,5}$/);
const origin = "http://127.0.0.1:" + port;
const browser = await chromium.launch({
  headless: true,
  channel: process.platform === "win32" ? "msedge" : undefined,
});
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(60000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/analyze") {
      return route.fulfill({ status: 422, json: { detail: "Fixture refusal" } });
    }
    return route.continue();
  });
  await page.goto(origin + "/planner");
  const form = page.locator("form.planner-fields");
  assert.equal(await form.getAttribute("method"), "post");
  assert.equal(await form.evaluate(element => Array.from(new FormData(element)).length), 0);
  await form.locator("#planner-market").selectOption({ index: 1 });
  const selected = await form.locator("#planner-market").inputValue();
  await form.locator("#planner-timeframe").selectOption("1h");
  const pending = page.waitForRequest(origin + "/api/analyze");
  await form.locator("button[type=submit]").click();
  const request = await pending;
  const payload = request.postDataJSON();
  assert.ok(request.method() === "POST" && payload.timeframe === "1h" && payload.symbol === selected);
  await page.getByText("Fixture refusal").waitFor();
  assert.ok(page.url() === origin + "/planner");
  console.log("Planner submitted the selected controls without URL parameters");
} finally {
  await browser.close();
}
