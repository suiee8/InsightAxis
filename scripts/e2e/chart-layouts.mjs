// Run against npm run dev. All market responses are synthetic.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.IA_WEB_URL ?? "http://127.0.0.1:3000");
const browser = await chromium.launch(process.env.IA_BROWSER_PATH
  ? { executablePath: process.env.IA_BROWSER_PATH }
  : { channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge" });

try {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1920, height: 1080 } });
  await context.routeWebSocket(/.*/, (ws) => {
    if (new URL(ws.url()).host === base.host) ws.connectToServer();
    else ws.close();
  });
  const candleRequests = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base.origin) return route.continue();
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.port !== "8000") return route.abort();
    const symbol = url.searchParams.get("symbol");
    const venue = url.searchParams.get("venue");
    const timeframe = url.searchParams.get("timeframe");
    const instrument = {
      venue, symbol, name: symbol, market_type: symbol?.includes(":") ? "perp" : "spot", asset_class: "crypto",
      delayed: false, transport: "direct", timeframes: ["1m", "5m"], price_precision: 2,
    };
    const headers = { "access-control-allow-origin": base.origin };
    if (url.pathname === "/api/v1/instrument") return route.fulfill({ json: instrument, headers });
    if (url.pathname === "/api/v1/candles") {
      candleRequests.push([symbol, timeframe]);
      const values = Array.from({ length: 240 }, (_, i) => 200 + i);
      const step = timeframe === "5m" ? 300000 : 60000;
      return route.fulfill({ headers, json: {
        source: "fixture", delayed: false, has_more: false, stale: false, fetched_at: Date.now(), instrument,
        columns: {
          ts: values.map((_, i) => 1700000100000 - (239 - i) * step),
          o: values, h: values.map((p) => p + 2), l: values.map((p) => p - 1), c: values.map((p) => p + 1),
          v: values.map(() => 10), is_closed: values.map((_, i) => i < values.length - 1),
        },
      } });
    }
    return route.fulfill({ headers, json: { server_time: Date.now(), venues: {}, quotes: {} } });
  });
  const page = await context.newPage();
  const load = async () => {
    await page.goto(base.href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__insightaxis?.bars() === 240);
  };
  await load();
  const button = (name) => page.getByRole("button", { name, exact: true });
  assert.equal(await button("1 chart").getAttribute("aria-pressed"), "true");
  await button("4 charts").click();
  await page.getByRole("region", { name: "Chart 4: BTC/USDT:USDT" }).locator(".legend .vals").first().waitFor();
  await page.getByRole("combobox", { name: "Chart 2 symbol" }).selectOption("binance:BTC/USDT");
  const plot = page.getByRole("region", { name: "Chart 2: BTC/USDT" });
  const legend = plot.locator(".legend .vals").first();
  await legend.waitFor();
  assert.equal(candleRequests.filter(([s, tf]) => s === "BTC/USDT" && tf === "1m").length, 1);

  const main = page.getByRole("region", { name: "BTC/USDT chart", exact: true });
  const closeBefore = await legend.innerText();
  const primaryLegend = main.locator(".legend .vals").first();
  const canvas = await main.locator(".chart-host").boundingBox();
  assert.ok(canvas);
  await page.mouse.move(canvas.x + canvas.width * 0.4, canvas.y + 100);
  await page.waitForFunction((previous) => {
    const all = [...document.querySelectorAll(".chart-grid > .chart-panel")];
    const text = all.slice(0, 2).map((panel) => panel.querySelector(".legend .vals")?.textContent);
    return text[0] !== previous && text[0] === text[1];
  }, closeBefore);
  assert.equal(await primaryLegend.innerText(), await legend.innerText());

  const secondary = await plot.locator(".chart-host").boundingBox();
  assert.ok(secondary);
  const oldVisible = await page.evaluate(() => window.__insightaxis.counters().visible);
  await page.mouse.move(secondary.x + secondary.width * 0.5, secondary.y + 110);
  await page.mouse.wheel(0, -420);
  await page.waitForFunction((previous) => window.__insightaxis.counters().visible < previous, oldVisible);

  await button("2 charts").click();
  await page.getByRole("combobox", { name: "Chart 2 timeframe" }).selectOption("5m");
  await plot.locator(".legend").filter({ hasText: "BTC/USDT · 5m" }).first().waitFor();
  await load();
  assert.equal(await button("2 charts").getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("combobox", { name: "Chart 2 symbol" }).inputValue(), "binance:BTC/USDT");
  assert.equal(await page.getByRole("combobox", { name: "Chart 2 timeframe" }).inputValue(), "5m");
  await button("1 chart").click();
  assert.equal(await page.locator(".chart-grid > .chart-panel").count(), 1);
  console.log("PASS chart layouts persist, share matching streams, and synchronize the crosshair and visible time.");

  await button("Bar replay").click();
  const replay = page.getByRole("region", { name: "Bar replay chart" });
  const position = replay.getByRole("slider", { name: "Replay position" });
  await position.waitFor();
  assert.equal(await main.isVisible(), false);
  assert.equal(await position.getAttribute("max"), "238");
  const start = Number(await position.inputValue());
  const replayLegend = replay.locator(".legend .vals").first();
  await replayLegend.waitFor();
  const previous = await replayLegend.innerText();
  await button("Next bar").click();
  assert.equal(Number(await position.inputValue()), start + 1);
  await page.waitForFunction((old) => document.querySelector('[aria-label="Bar replay chart"] .legend .vals')?.textContent !== old, previous);
  await button("Previous bar").click();
  assert.equal(Number(await position.inputValue()), start);
  await position.press("End");
  assert.equal(Number(await position.inputValue()), 238);
  assert.equal(await button("Next bar").isDisabled(), true);
  await button("Bar replay").click();
  assert.equal(await replay.count(), 0);
  assert.equal(await main.isVisible(), true);
  console.log("PASS bar replay steps through closed candles and restores the live dashboard chart on exit.");

  const compare = main.getByRole("combobox", { name: "Compare symbol" });
  await compare.selectOption("binance:ETH/USDT");
  await main.getByText("ETH/USDT rebased to the primary price", { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.__insightaxis.counters().comparisonSnapshotPoints), 240);
  await compare.selectOption("");
  assert.equal(await page.evaluate(() => window.__insightaxis.counters().comparisonSnapshotPoints), undefined);
  console.log("PASS symbol comparison plots aligned candles and removes the overlay when cleared.");
} finally {
  await browser.close();
}
