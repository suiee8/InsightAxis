// Real exchange check for the Trading page. No fixtures or intercepted market responses.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import markets from "../../apps/api/src/insightaxis_api/market_registry.json" with { type: "json" };

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: process.env.IA_BROWSER ?? "msedge" });
const failures = [];
const frames = process.argv.includes("--quick") ? ["1m"] :
  ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"];

async function check(page, market, tf) {
  const key = market.venue + ":" + market.symbol + ":" + tf;
  const group = page.getByRole("group", { name: "Timeframe", exact: true });
  await group.getByRole("button", { name: tf === "1d" ? "1D" : tf, exact: true }).click();
  // Require a drawn event and then a later exchange timestamp for this exact stream.
  // Metadata, socket connections and REST polling alone cannot pass.
  const sample = async (previous = 0) => {
    const result = await page.waitForFunction(({ key, previous }) => {
      const chart = window.__insightaxis;
      if (chart?.loaded() !== key || chart.bars() < 2) return false;
      const status = chart.stream();
      const bar = chart.lastBar();
      const ticks = chart.tickToPixel().n;
      const headline = document.querySelector(".trading-quote [data-price]")?.getAttribute("data-price");
      if (status?.state !== "live" || status.delayed || status.transport !== "direct" ||
          !status.dataTime || status.dataTime <= previous || Math.abs(Date.now() - status.dataTime) > 30_000 ||
          !ticks || !bar || bar.c <= 0 || bar.h < Math.max(bar.o, bar.c) || bar.l > Math.min(bar.o, bar.c) ||
          Number(headline) !== bar.c) return false;
      return { at: status.dataTime, close: bar.c, ticks, bars: chart.bars() };
    }, { key, previous }, { timeout: 45_000, polling: 100 });
    return result.jsonValue();
  };
  const first = await sample();
  const second = await sample(first.at);
  const status = page.getByRole("status", { name: "Binance feed: Streaming" });
  await status.waitFor({ timeout: 5_000 });
  assert.equal(await page.locator(".chart-host").count(), 1);
  assert.equal(await page.locator(".chart-feed .dot, .mode-banner").count(), 0);
  assert.ok(second.ticks >= first.ticks);
  console.log("PASS", key, new Date(first.at).toISOString(), "->", new Date(second.at).toISOString(),
    "price", second.close, "drawn ticks", second.ticks, "bars", second.bars);
}

try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 }, reducedMotion: "reduce" });
  page.on("pageerror", error => failures.push(error.message));
  await page.goto(new URL("/trading?market=btc", base).href, { waitUntil: "domcontentloaded" });
  await page.locator(".chart-host").waitFor();
  for (const market of markets) {
    await page.locator('.wl-item[data-symbol="' + market.symbol + '"]').click();
    for (const tf of frames) {
      try {
        await check(page, market, tf);
      } catch (error) {
        const message = [market.id, tf, error.message.split("\n")[0], await page.locator(".chart-feed").allTextContents()];
        console.error("FAIL", message);
        failures.push(message);
      }
    }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
