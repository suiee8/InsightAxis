// Run against the local web and API. IA_REQUIRE_HISTORY=1 also requires real chart candles.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import markets from "../../apps/api/src/insightaxis_api/market_registry.json" with { type: "json" };

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const navigation = { waitUntil: "domcontentloaded", timeout: 60_000 };
const browser = await chromium.launch({
  channel: process.env.IA_BROWSER ?? "msedge",
  args: ["--enable-unsafe-swiftshader"],
});

const trackErrors = (page, errors) => {
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    const text = message.text();
    if (message.type() === "error" && text.includes('/atlas/[slug]') && text.includes("encountered URL data")) {
      errors.push(text);
    }
  });
};

try {
  const atlas = await browser.newPage({ reducedMotion: "reduce" });
  const atlasErrors = [];
  trackErrors(atlas, atlasErrors);
  for (const { id, name } of markets) {
    const response = await atlas.goto(new URL(`/atlas/${id}`, base).href, navigation);
    assert.equal(response?.status(), 200);
    await atlas.getByRole("heading", { name: `${name} market`, exact: true, level: 1 }).waitFor();
  }
  const missing = await atlas.goto(new URL("/atlas/unknown-market", base).href, navigation);
  assert.equal(missing?.status(), 404);
  await atlas.getByRole("heading", { name: "Page not found", exact: true, level: 1 }).waitFor();
  assert.deepEqual(atlasErrors, []);
  await atlas.close();
  console.log("PASS Atlas market pages and unknown-market 404");

  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 864 }, reducedMotion: "no-preference" });
    const page = await context.newPage();
    const errors = [];
    trackErrors(page, errors);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("old-chart-layout-set")) return;
      sessionStorage.setItem("old-chart-layout-set", "true");
      localStorage.setItem("ia.dashboard.v1", JSON.stringify({ version: 6, state: { chartLayout: 2 } }));
    });
    const nav = name => page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("link", { name, exact: true });

    await page.goto(base, navigation);
    if (width <= 760) {
      const stage = page.locator(".bull-stage");
      await stage.locator("img").waitFor();
      assert.equal(await stage.locator("canvas").count(), 0, "Mobile starts with the poster");
      await stage.click();
    }
    await page.locator('.bull-stage[data-model-ready="true"] canvas').waitFor();
    assert.equal(await page.locator(".bull-canvas").evaluate(node => getComputedStyle(node).scale), "0.765");
    assert.equal(await page.locator(".bull-stage button").count(), 0);
    assert.equal(await page.locator(".market-card").count(), 4);
    assert.equal(await page.getByRole("button", { name: "Tools", exact: true }).count(), 0);
    const stars = page.locator(".starfield-surface");
    const animatedLayers = () => stars.evaluateAll(surfaces =>
      surfaces.filter(surface => surface.getAnimations().some(animation => animation.playState === "running")).length,
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await animatedLayers(), 0, "Reduced motion keeps the starfield still");
    assert.equal(await page.locator(".starfield-entrance").isVisible(), false);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    if (width <= 760) assert.equal(await animatedLayers(), 0, "Small screens keep a static starfield");
    else assert.ok(await animatedLayers() > 0, "Desktop starfield animates when motion is enabled");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await animatedLayers(), 0, "The animation stops when reduced motion is enabled again");

    const search = page.getByRole("dialog", { name: "Search symbols" });
    assert.equal(await page.locator('dialog[aria-label="Search symbols"]').count(), 0, "Search mounts on first use");
    await page.keyboard.press("Control+k");
    await search.getByRole("combobox", { name: "Ticker, pair, or asset name" }).waitFor();
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });

    await nav("Markets").click();
    const marketsSection = page.getByRole("region", { name: "Binance markets" });
    await marketsSection.getByRole("link", { name: "Gold", exact: true }).click();
    await page.getByRole("heading", { name: "Gold market", exact: true, level: 1 }).waitFor();

    await page.getByRole("link", { name: "Open chart for Gold" }).click();
    await page.getByRole("heading", { name: /Gold XAU/ }).waitFor();
    await page.locator(".chart-host").waitFor();
    assert.equal(await page.locator(".chart-host").count(), 1);
    assert.equal(await page.locator(".trading-heading .badge").count(), 0);
    assert.equal(await page.locator(".chart-workspace .badge").count(), 1);
    await page.getByRole("button", { name: "Chart settings" }).click();
    await page.getByLabel("Drawing tool", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Chart settings" }).click();
    await page.getByRole("button", { name: "Bar replay", exact: true }).click();
    await page.getByRole("region", { name: "Bar replay chart" }).waitFor();
    assert.equal(await page.locator(".chart-host").count(), 1);
    await page.getByRole("button", { name: "Live chart", exact: true }).click();

    await page.locator('.wl-item[data-symbol="BTC/USDT"]').click();
    await page.waitForURL(/market=btc/);
    const requireHistory = process.env.IA_REQUIRE_HISTORY === "1";
    await page.waitForFunction(required => {
      const loaded = window.__insightaxis?.loaded()?.startsWith("binance:BTC/USDT:");
      return (loaded && (window.__insightaxis?.bars() ?? 0) > 0) ||
        (!required && document.querySelector(".chart-overlay [role=alert]"));
    }, requireHistory, { timeout: 45_000 });
    const bars = await page.evaluate(() => window.__insightaxis?.bars() ?? 0);
    if (requireHistory) assert.ok(bars > 0, "Expected candles from the configured API");
    if (bars > 0) {
      const panes = page.locator(".chart-host .legend-pane");
      assert.equal(await panes.count(), 1, "Volume belongs on the default price pane");
      await page.getByRole("button", { name: "Chart settings" }).click();
      await page.getByTestId("indicator-button").click();
      await page.getByRole("checkbox", { name: /RSI 14/ }).check();
      await page.waitForFunction(() => document.querySelectorAll(".chart-host .legend-pane").length === 2);
      await page.getByRole("checkbox", { name: /RSI 14/ }).uncheck();
      await page.waitForFunction(() => document.querySelectorAll(".chart-host .legend-pane").length === 1);
      await page.getByRole("button", { name: "Chart settings" }).click();
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

    await page.route("**/api/v1/evidence/live-venues", route => route.fulfill({ json: { venues: [] } }));
    await page.reload();
    await page.getByRole("status").filter({ hasText: "Live chart is disabled" }).waitFor();
    assert.equal(await page.locator(".chart-host").count(), 0);

    await page.route(/\/api\/v1\/quotes\?/, route => route.fulfill({ json: {
      quotes: {},
      last_closes: { "binance:BTC/USDT": { price: 105, ts: 1_800_000_000_000, timeframe: "4h" } },
    } }));
    await nav("Dashboard").click();
    const cachedPrice = page.locator(".market-card").filter({ has: page.getByRole("heading", { name: "Bitcoin", exact: true }) });
    await cachedPrice.getByText("Stored 4h close", { exact: false }).waitFor();
    await page.route(/\/api\/v1\/quotes\?/, route => route.fulfill({ status: 503, json: { detail: "Test outage" } }));
    await page.getByRole("button", { name: "Retry quotes" }).click();
    await page.getByText("The quote service could not be refreshed.").waitFor();
    await cachedPrice.getByText("Stored 4h close", { exact: false }).waitFor();

    let last = 100;
    await page.route(/\/api\/v1\/quotes\?/, route => route.fulfill({ json: {
      quotes: { "binance:BTC/USDT": { last, change_pct: null, delayed: false, ts: Date.now() } },
    } }));
    const retryQuotes = page.getByRole("button", { name: "Retry quotes" });
    await retryQuotes.click();
    await cachedPrice.locator('[data-price="100"]').waitFor();
    last = 101;
    await retryQuotes.click();
    const rise = cachedPrice.locator('[data-price="101"][data-move="up"]');
    await rise.waitFor();
    assert.equal(await rise.evaluate(node => node.getAnimations().length), 0, "Reduced motion keeps price shifts stationary");
    last = 98;
    await retryQuotes.click();
    await cachedPrice.locator('[data-price="98"][data-move="down"]').waitFor();

    await page.route("**/api/analyze", route => {
      const { symbol, timeframe } = route.request().postDataJSON();
      assert.equal(symbol, "XAU/USDT:USDT");
      assert.equal(timeframe, "1d");
      return route.fulfill({ json: {
        id: "planner-smoke", symbol, timeframe, biasLabel: "Lean long", confidence: "medium",
        plan: { entry: 3850, stop: 3830 },
      } });
    });
    await nav("Planner").click();
    const market = page.getByLabel("Market", { exact: true });
    const timeframe = page.getByLabel("Timeframe", { exact: true });
    await market.selectOption("XAU/USDT:USDT");
    await timeframe.selectOption("1d");
    await page.getByRole("button", { name: "Analyze", exact: true }).click();
    await page.getByLabel("Journal note").fill("Planner smoke test");
    await page.getByRole("button", { name: "Save simulated plan and note" }).click();
    await page.getByRole("region", { name: "Browser paper journal" }).getByText("Planner smoke test", { exact: true }).waitFor();
    assert.equal(await market.inputValue(), "XAU/USDT:USDT");
    assert.equal(await timeframe.inputValue(), "1d");

    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px · 3D rendering · starfield motion preference · deep links · one chart · ${bars} candles · quote recovery and direction · planner journal`);
    await context.close();
  }
} finally {
  await browser.close();
}
