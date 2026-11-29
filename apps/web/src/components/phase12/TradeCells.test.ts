import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CostLabel, MarketCell, SignalCell, planCostR } from "./TradeCells";

describe("Collection market and signal cells", () => {
  it("renders market, interval, and venue as separate stacked elements", () => {
    const html = renderToStaticMarkup(createElement(MarketCell, { symbol: "ETH/USDT", interval: "1h", venue: "binance" }));
    expect(html).toContain('<strong>ETH/USDT</strong><span class="phase12-cell-line">1H</span>');
    expect(html).toContain('<span class="phase12-cell-line">binance</span>');
    expect(html).toContain("Not covered by the evidence base");
  });

  it("renders bias, confidence, and decision source as separate elements", () => {
    const html = renderToStaticMarkup(createElement(SignalCell, { bias: "no_trade", confidence: "low", source: "Engine only" }));
    expect(html).toContain('data-bias="no_trade">no trade</span><span class="phase12-cell-line">low confidence</span>');
    expect(html).toContain('<span class="phase12-cell-line">Engine only</span>');
  });

  it("adds the cost label using the declared round-trip assumptions", () => {
    const cost = planCostR(100, 99.8, 100.5);
    expect(cost).toBeCloseTo(1.203);
    const html = renderToStaticMarkup(createElement(CostLabel, { cost, estimated: true }));
    expect(html).toContain("Cost-dominated");
    expect(planCostR(100, 100, 100)).toBeNull();
  });
});
import { createElement } from "react";
