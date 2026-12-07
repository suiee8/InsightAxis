// Run against npm run dev. All market responses are synthetic.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.IA_WEB_URL ?? "http://127.0.0.1:3000");
const browser = await chromium.launch(process.env.IA_BROWSER_PATH
  ? { executablePath: process.env.IA_BROWSER_PATH }
  : { channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge" });

try {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1920, height: 1080 } });
  const candleEnd = Math.floor(Date.now() / 60000) * 60000;
  await context.routeWebSocket(/.*/, (ws) => {
    const url = new URL(ws.url());
    if (url.host === base.host) ws.connectToServer();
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
      const vertices = [[0, 100], [16, 100], [26, 120], [36, 106], [46, 120], [56, 106], [66, 120], [80, 96], [239, 96]];
      const values = Array.from({ length: 240 }, (_, i) => {
        if (symbol !== "SOL/USDT" || i === 0) return symbol === "SOL/USDT" ? 100 : 200 + i;
        const end = vertices.findIndex(([index]) => index >= i);
        const [[a, from], [b, to]] = vertices.slice(end - 1, end + 1);
        return from + (to - from) * (i - a) / (b - a);
      });
      const opens = values.map((price, i) => symbol === "SOL/USDT" ? values[i - 1] ?? price : price);
      const wick = symbol === "SOL/USDT" ? 0.25 : 1;
      const step = timeframe === "5m" ? 300000 : 60000;
      return route.fulfill({ headers, json: {
        source: "fixture", delayed: false, has_more: false, stale: false, fetched_at: Date.now(), instrument,
        columns: {
          ts: values.map((_, i) => candleEnd - (239 - i) * step),
          o: opens, h: values.map((p, i) => Math.max(opens[i], p) + wick),
          l: values.map((p, i) => Math.min(opens[i], p) - wick), c: values,
          v: values.map(() => 10), is_closed: values.map((_, i) => i < values.length - 1),
        },
      } });
    }
    return route.fulfill({ headers, json: { server_time: Date.now(), venues: {}, quotes: {} } });
  });
  const page = await context.newPage();
  // Playwright routes page WebSockets. Stub the constructor inside the dedicated worker.
  await context.route(/\/_next\/static\/chunks\/turbopack-apps_web_src_lib_market_market_worker_ts.*\.js$/, async (route) => {
    const response = await route.fetch();
    const stub = `
      globalThis.WebSocket = class {
        static OPEN = 1;
        readyState = 1;
        constructor(url) {
          this.channel = new BroadcastChannel("fixture-trades");
          this.channel.onmessage = ({ data }) => {
            if (new URL(url).hostname === "stream.binance.com") this.onmessage?.({ data });
          };
          queueMicrotask(() => this.onopen?.());
        }
        send() {}
        close() {
          this.readyState = 3;
          this.channel.close();
          this.onclose?.({});
        }
      };
    `;
    await route.fulfill({ response, body: stub + await response.text() });
  });
  const load = async () => {
    await page.goto(new URL("/trading", base).href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__insightaxis?.bars() === 240);
  };
  await load();
  const feed = page.locator(".dash-head").getByRole("status", { name: "Binance feed: Awaiting exchange update" });
  await feed.waitFor();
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

  const profile = main.getByRole("combobox", { name: "Volume profile", exact: true });
  await profile.selectOption("visible");
  const observed = main.getByRole("region", { name: "Observed trade volume profile" });
  await observed.getByText("No recorded trades in this range.").waitFor();
  await page.evaluate(() => {
    const publisher = new BroadcastChannel("fixture-trades");
    const now = Date.now();
    for (const [seq, price, size] of [[1, 431, 2], [2, 431, 3], [3, 447, 4]]) {
      publisher.postMessage(JSON.stringify({
        stream: "btcusdt@aggTrade", data: { e: "aggTrade", E: now, s: "BTCUSDT", p: String(price), q: String(size), l: seq, T: now, m: false },
      }));
    }
    publisher.close();
  });
  await observed.getByRole("meter").first().waitFor();
  await page.locator(".dash-head").getByRole("status", { name: "Binance feed: Live", exact: true }).waitFor();
  assert.deepEqual(await observed.getByRole("meter").evaluateAll((meters) => meters.map((meter) => meter.value)), [4, 5]);
  await profile.selectOption("session");
  await observed.getByRole("heading", { name: "UTC session volume profile" }).waitFor();
  await observed.getByRole("meter").first().waitFor();
  assert.deepEqual(await observed.getByRole("meter").evaluateAll((meters) => meters.map((meter) => meter.value)), [4, 5]);
  console.log("PASS visible range and UTC session profiles sum observed trade sizes.");

  await profile.selectOption("off");
  await page.locator('.wl-item[data-symbol="SOL/USDT"]').click();
  await page.getByTestId("pattern-button").click();
  await page.locator('input[data-layer="chart"]').check();
  await page.getByTestId("pattern-button").click();
  const patterns = page.getByTestId("pattern-list");
  await patterns.getByText("Triple top (bear)", { exact: true }).waitFor();
  await patterns.getByText(/pattern quality \d+\/100 \(descriptive\)/).first().waitFor();
  await page.getByTestId("pattern-button").click();
  await page.locator('input[data-layer="candles"]').check();
  await page.getByTestId("pattern-button").click();
  await patterns.getByText(/candle strength \d+\/100 \(body share of range\)/).first().waitFor();
  console.log("PASS detected patterns show descriptive quality and candle strength.");
} finally {
  await browser.close();
}
