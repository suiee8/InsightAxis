import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: process.env.IA_BROWSER ?? "msedge" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let metadata = 0, older = 0, initial = 0;
  await page.context().route("**/api/v1/instrument?*", route => {
    metadata++;
    return route.abort();
  });
  await page.context().route("**/api/v1/candles?*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("end")) {
      older++;
      return route.fulfill({ status: 503, json: { detail: "Older history offline" },
        headers: { "access-control-allow-origin": "*" } });
    }
    initial++;
    if (initial === 1) {
      const response = await route.fetch();
      const body = await response.json();
      assert.ok(body.columns.ts.length);
      for (const key of Object.keys(body.columns)) body.columns[key] = [];
      return route.fulfill({ response, json: { ...body, count: 0 } });
    }
    // Request a small real page so the worker tries to load earlier bars.
    url.searchParams.set("limit", "100");
    return route.continue({ url: url.href });
  });
  await page.goto(base + "/trading");
  await page.waitForFunction(() => /BTC\/USDT \u00b7 1m\s+O [0-9]/.test(document.body.innerText));
  assert.ok(metadata && initial >= 2 && older, JSON.stringify({ metadata, initial, older }));
  assert.equal(await page.getByText("History unavailable").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Chart recovered from an empty page with metadata and older history offline.");
} finally {
  await browser.close();
}
