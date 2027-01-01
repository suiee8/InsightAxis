import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import axe from "axe-core";

const target = process.env.IA_AUDIT_URL ?? process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const output = path.resolve("artifacts/workspace-audit");
const routes = [
  ["home", "/"],
  ["trading", "/trading"],
  ["atlas", "/atlas"],
  ["atlas-btc", "/atlas/btc"],
  ["atlas-eth", "/atlas/eth"],
  ["atlas-gold", "/atlas/gold"],
  ["atlas-silver", "/atlas/silver"],
  ["collection", "/collection"],
  ["backtest", "/backtest"],
  ["evidence", "/evidence"],
  ["data-health", "/data-health"],
  ["planner", "/planner"],
  ["settings-ai", "/settings/ai"],
  ["alerts", "/alerts"],
  ["status", "/status"],
  ["methodology", "/methodology"],
  ["about", "/about"],
  ["privacy", "/privacy"],
  ["terms", "/terms"],
  ["risk-disclaimer", "/risk-disclaimer"],
  ["signin", "/signin"],
  ["404", "/__phase21_visual_audit_not_found__"],
];
const widths = [1440, 768, 390];
const selectedRoutes = process.env.IA_AUDIT_ROUTE
  ? routes.filter(([, route]) => route === process.env.IA_AUDIT_ROUTE)
  : routes;
if (process.env.IA_AUDIT_WIDTHS) {
  widths.splice(0, widths.length, ...process.env.IA_AUDIT_WIDTHS.split(",").map(Number));
}
assert.ok(selectedRoutes.length, `No route matches ${process.env.IA_AUDIT_ROUTE}`);
const launchOptions = { headless: true };
if (process.env.IA_BROWSER_EXECUTABLE) launchOptions.executablePath = process.env.IA_BROWSER_EXECUTABLE;
else launchOptions.channel = "msedge";

await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch(launchOptions);
const results = [];

try {
  for (const width of widths) {
    const directory = path.join(output, String(width));
    await fs.mkdir(directory, { recursive: true });

    for (const [slug, route] of selectedRoutes) {
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 900 },
        reducedMotion: "reduce",
      });
      let pageErrors = 0;
      page.on("pageerror", () => { pageErrors += 1; });

      try {
        const response = await page.goto(new URL(route, target).href, {
          timeout: 45_000,
          waitUntil: "domcontentloaded",
        });
        assert.ok(response, `${route} returned no response`);
        await page.evaluate(() => document.fonts.ready);
        if (route === "/trading") {
          await page.waitForFunction(() => (window.__insightaxis?.bars() ?? 0) > 0 ||
            document.querySelector(".chart-overlay [role=alert], .chart-message .ai-sub, .chart-message [role=alert]"),
          null, { timeout: 15_000 }).catch(() => {});
        } else if (route === "/" || route.startsWith("/atlas")) {
          await page.locator(".market-card-value strong, .market-feed-notice").first().waitFor({ timeout: 15_000 }).catch(() => {});
        }
        await page.addScriptTag({ content: axe.source });
        const violations = await page.evaluate(async () => (
          await window.axe.run({
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
          })
        ).violations.map(({ id, impact, help, nodes }) => ({
          id,
          impact,
          help,
          nodes: nodes.map(({ target, html, failureSummary }) => ({ target, html, failureSummary })),
        })));
        const viewport = await page.evaluate(() => {
          const offenders = [...document.body.querySelectorAll("*")]
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return {
                tag: element.tagName,
                id: element.id,
                className: typeof element.className === "string" ? element.className : "",
                left: Math.round(rect.left),
                right: Math.round(rect.right),
                width: Math.round(rect.width),
              };
            })
            .filter(({ width, left, right }) => width > 0 && (left < 0 || right > innerWidth + 1))
            .slice(0, 8);
          return {
            innerWidth,
            clientWidth: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            offenders,
          };
        });
        const overflow = viewport.scrollWidth > viewport.innerWidth;
        const status = response.status();
        await page.screenshot({
          path: path.join(directory, `${slug}.png`),
          animations: "disabled",
        });

        results.push({ route, width, status, violations, overflow, pageErrors, ...(overflow ? { viewport } : {}) });
        console.log(`${width} ${route} ${status} · ${violations.length} axe violations${overflow ? " · overflow" : ""}`);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}

await fs.writeFile(
  path.join(output, "audit-report.json"),
  `${JSON.stringify({ target, widths, routeCount: selectedRoutes.length, results }, null, 2)}\n`,
);

const failures = results.filter(({ route, status, violations, overflow, pageErrors }) => (
  status !== (route === "/__phase21_visual_audit_not_found__" ? 404 : 200)
  || violations.length > 0
  || overflow
  || pageErrors > 0
));
if (failures.length) {
  console.error(`${failures.length} visual audit cases need attention.`);
  process.exitCode = 1;
} else {
  console.log(`Visual audit passed: ${results.length} route/viewport cases.`);
}
