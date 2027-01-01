import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import Alerts from "./alerts/page";
import Backtest from "./backtest/page";
import AiSettings from "./settings/ai/page";
import SignIn from "./signin/page";

vi.mock("@/components/alerts/AlertsPanel", () => ({ AlertsPanel: () => "alert controls" }));
vi.mock("@/components/settings/AiSettings", () => ({ AiSettings: () => "provider controls" }));
vi.mock("@/components/backtest/BacktestHub", () => ({ BacktestHub: () => "strategy controls" }));

afterEach(() => vi.unstubAllEnvs());

it("serves published backtests and keeps private controls out of the public site", () => {
  vi.stubEnv("APP_MODE", "demo");
  const html = renderToStaticMarkup(Backtest());
  expect(html).toContain("Final historical tests");
  expect(html).toContain("All published benchmark results");
  expect(html).toMatch(/<title>[^<]+ · mean [^<]+ · 95% CI [^<]+<\/title>/);
  expect(html).not.toContain("<title></title>");
  expect(html).not.toContain("strategy controls");
  for (const page of [Alerts(), AiSettings(), SignIn({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })]) {
    const view = renderToStaticMarkup(page);
    expect(view).toContain("Private workspace required");
    expect(view).not.toMatch(/alert controls|provider controls|auth\/google/);
  }
});

it.each(["local", "private-host"])("keeps the tools available in %s mode", mode => {
  vi.stubEnv("APP_MODE", mode);
  expect(renderToStaticMarkup(Backtest())).toContain("strategy controls");
  expect(renderToStaticMarkup(Alerts())).toContain("alert controls");
  expect(renderToStaticMarkup(AiSettings())).toContain("provider controls");
});
