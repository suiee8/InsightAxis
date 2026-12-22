// Run the bundled replay. Intercept live analysis so no provider is contacted.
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
  let attempts = 0;
  page.setDefaultTimeout(120000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/analyze") {
      if (++attempts === 1) return route.fulfill({ status: 422, json: { detail: "Fixture refusal" } });
      const { symbol, timeframe } = route.request().postDataJSON();
      return route.fulfill({ json: {
        id: "planner-check", symbol, timeframe: attempts === 2 ? "1d" : timeframe,
        biasLabel: "Long", confidence: "medium", plan: { entry: 105, stop: 101 },
      } });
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
  const replay = page.getByRole("region", { name: "Synthetic replay" });
  await replay.getByRole("heading", { name: "Long", exact: true }).waitFor();
  await replay.getByRole("button", { name: "Candle 280" }).press("Enter");
  await replay.getByRole("heading", { name: "No Trade" }).waitFor();
  await replay.getByText(/1\.50 ATR.*0\.84R.*1\.00R/).waitFor();
  const selectedCandle = replay.getByRole("button", { name: "Candle 280", pressed: true });
  const labelColor = () => selectedCandle.evaluate(async button => {
    await Promise.all(button.getAnimations().map(animation => animation.finished));
    return getComputedStyle(button).color;
  });
  const normalColor = await labelColor();
  await selectedCandle.hover();
  assert.equal(await labelColor(), normalColor);
  assert.equal(attempts, 0);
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
  const analyze = form.getByRole("button", { name: "Analyze", exact: true });
  const save = page.getByRole("button", { name: "Save simulated plan and note" });
  await analyze.click();
  await page.getByText(/does not match this market/).waitFor();
  assert.equal(await save.count(), 0);
  await analyze.click();
  await page.getByLabel("Journal note").fill("Only for this market");
  await form.locator("#planner-market").selectOption({ index: 0 });
  assert.equal(await save.count(), 0);
  await analyze.click();
  await save.waitFor();
  assert.equal(await page.getByLabel("Journal note").inputValue(), "");
  await form.locator("#planner-timeframe").selectOption("4h");
  assert.equal(await save.count(), 0);
  assert.ok(page.url() === origin + "/planner");
  console.log("Planner submitted the selected controls without URL parameters");
} finally {
  await browser.close();
}
