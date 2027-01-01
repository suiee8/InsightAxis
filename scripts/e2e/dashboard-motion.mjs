// Run against a running web server. The profile uses Edge with software WebGL.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const browser = await chromium.launch({
  channel: process.env.IA_BROWSER ?? "msedge",
  args: ["--enable-unsafe-swiftshader"],
});

const profiles = [
  { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
];

try {
  for (const profile of profiles) {
    const initialPage = await browser.newPage({ ...profile, javaScriptEnabled: false });
    const response = await initialPage.goto(new URL("/about", base).href, { waitUntil: "load", timeout: 45_000 });
    assert.equal(response?.status(), 200);
    const spark = initialPage.locator(".starfield-sparks").first();
    assert.equal(await spark.evaluate(node => getComputedStyle(node).animationName), "starfield-gather");
    assert.equal(await spark.locator("path").first().evaluate(node => getComputedStyle(node).fill), "rgb(255, 255, 255)");
    const starCount = selector => initialPage.locator(selector).evaluateAll(paths =>
      paths.reduce((sum, path) => sum + (path.getAttribute("d")?.match(/M/g)?.length ?? 0), 0),
    );
    assert.ok(await starCount(".starfield-sparks path") >= 360);
    assert.ok(await starCount(".starfield-surface path") >= 700);
    await initialPage.close();

    const page = await browser.newPage(profile);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error" && /THREE\.|WebGL:.*(?:INVALID_|ERROR)/.test(message.text())) errors.push(message.text());
    });
    await page.addInitScript(() => {
      const probe = window.dashboardMotion = {
        heading: null, burst: null, workerStart: null, rendered: null,
        frameGaps: [], longTasks: [], mainWebGL: 0, glyphPaints: {}, glyphColors: {},
      };
      const fill = CanvasRenderingContext2D.prototype.fill;
      CanvasRenderingContext2D.prototype.fill = function (...args) {
        if (this.canvas.classList.contains("starfield-glyphs")) {
          const route = location.pathname;
          probe.glyphPaints[route] = (probe.glyphPaints[route] ?? 0) + 1;
          probe.glyphColors[route] = this.fillStyle;
        }
        return fill.apply(this, args);
      };
      const originalTransfer = HTMLCanvasElement.prototype.transferControlToOffscreen;
      HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
        if (this.closest(".bull-canvas")) probe.workerStart = performance.now();
        return originalTransfer.call(this);
      };
      const originalContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type.startsWith("webgl") && this.closest(".bull-canvas")) probe.mainWebGL++;
        return originalContext.call(this, type, ...args);
      };
      new PerformanceObserver(list => {
        for (const { startTime, duration } of list.getEntries()) probe.longTasks.push([startTime, duration]);
      }).observe({ type: "longtask", buffered: true });

      let previous;
      function sample(now) {
        if (document.querySelector(".page-intro h1")) probe.heading ??= now;
        if (document.querySelector(".starfield-sparks")?.getAnimations().some(animation => animation.playState === "running")) {
          probe.burst ??= now;
        }
        if (previous !== undefined) probe.frameGaps.push([now, now - previous]);
        previous = now;
        if (document.querySelector('.bull-stage[data-model-ready="true"]')) probe.rendered = now;
        else requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await page.goto(new URL("/about", base).href, { waitUntil: "commit" });
    if (profile.isMobile) await page.locator(".bull-stage").click();
    await page.waitForFunction(() => window.dashboardMotion.rendered !== null, null, { timeout: 45_000 });
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector(".bull-canvas")).opacity) === 1);
    const probe = await page.evaluate(() => window.dashboardMotion);
    assert.ok(probe.burst !== null, "Expected an opening burst during navigation");
    assert.ok(probe.workerStart !== null, "The bull should use the render worker");
    assert.equal(probe.mainWebGL, 0, "The bull should stay off the main thread");
    assert.ok(await page.locator(".bull-canvas canvas").evaluate(canvas => canvas.width > 300));
    const star = page.locator(".starfield-surface").first();
    const time = await star.evaluate(node => node.getAnimations()[0].currentTime);
    await page.waitForFunction(start => document.querySelector(".starfield-surface").getAnimations()[0]?.currentTime > start, time);
    assert.deepEqual(errors, []);

    const workerTasks = probe.longTasks.filter(([start]) => start >= probe.workerStart && start <= probe.rendered);
    const workerGaps = probe.frameGaps.filter(([end, duration]) => end - duration >= probe.workerStart && end <= probe.rendered);
    const max = samples => Math.round(Math.max(0, ...samples.map(([, duration]) => duration)));
    console.log(`PASS ${profile.viewport.width}px · burst ${Math.round(probe.burst - probe.heading)}ms after heading · 3D worker · longest frame gap ${max(workerGaps)}ms during startup · longest main-thread task ${max(workerTasks)}ms after transfer`);

    const navigation = page.getByRole("navigation", { name: "Workspace", exact: true });
    for (const [link, path, title] of [["Markets", "/atlas", "Market quotes"], ["Evidence", "/evidence", "Trading evidence"], ["Backtests", "/backtest", "Strategy backtests"]]) {
      if (profile.isMobile) await page.getByRole("button", { name: "Menu", exact: true }).click();
      await navigation.getByRole("link", { name: link, exact: true }).click();
      await page.getByRole("heading", { name: title, level: 1, exact: true }).waitFor();
      await page.waitForFunction(route => window.dashboardMotion.glyphPaints[route] > 0, path);
      assert.equal(await page.evaluate(route => window.dashboardMotion.glyphColors[route], path), "#ffffff");
    }
    const backToEvidence = await page.evaluate(() => window.dashboardMotion.glyphPaints["/evidence"]);
    await page.goBack();
    await page.waitForFunction(previous => window.dashboardMotion.glyphPaints["/evidence"] > previous, backToEvidence);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.locator(".starfield-glyphs:visible").count(), 0);
    if (profile.isMobile) await page.getByRole("button", { name: "Menu", exact: true }).click();
    await navigation.getByRole("link", { name: "Dashboard", exact: true }).click();
    await page.getByRole("heading", { name: "Dashboard", level: 1 }).waitFor();
    assert.equal(await page.locator(".starfield-entrance:visible").count(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS ${profile.viewport.width}px · white glyph formation on navigation and history · reduced motion`);
    await page.close();
  }

  const fallback = await browser.newPage(profiles[0]);
  await fallback.addInitScript(() => { delete HTMLCanvasElement.prototype.transferControlToOffscreen; });
  await fallback.goto(new URL("/about", base).href, { waitUntil: "domcontentloaded" });
  const canvas = fallback.locator('.bull-stage[data-model-ready="true"] canvas');
  await canvas.waitFor({ timeout: 45_000 });
  assert.match(await canvas.getAttribute("data-engine"), /three\.js/);
  console.log("PASS 3D renders when canvas transfer is unavailable");
  await fallback.close();
} finally {
  await browser.close();
}
