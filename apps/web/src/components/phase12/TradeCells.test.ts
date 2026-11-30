import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CostLabel, MarketCell, SignalCell, planCostR } from "./TradeCells";
import { TradeRows } from "./TradeTable";
import type { PageOfTrades, Trade } from "@/lib/phase12";
import { createElement } from "react";

describe("Collection market and signal cells", () => {
  it("renders market, interval, and venue as separate stacked elements", () => {
    const html = renderToStaticMarkup(createElement(MarketCell, { symbol: "ETH/USDT", interval: "1h", venue: "binance" }));
    expect(html).toContain('<strong>ETH/USDT</strong><span class="phase12-cell-line">1h</span>');
    expect(html).toContain('<span class="phase12-cell-line">Binance</span>');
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

  it("renders all fifty returned trades without hiding lower rows in scroll spacers", () => {
    const data = {
      meta: { source: "Replayed" },
      trades: Array.from({ length: 50 }, (_, id) => ({
        id: String(id), symbol: "ETH/USDT", timeframe: "4h", venue: "binance",
        outcome: id === 49 ? "tp" : "sl", entry: 2000, stop: 1950, target1: 2150,
        r_gross: 3, net_r: 2.9, cost_r: 0.1, bars: 10, regime: "bull",
      }) as unknown as Trade),
    } as PageOfTrades;
    const html = renderToStaticMarkup(createElement(TradeRows, { data, onSelect: () => {} }));
    expect(html.match(/class="phase12-trade-row"/g)).toHaveLength(50);
    expect(html).toContain("Target hit");
    expect(html).toContain("Stop hit");
    expect(html).toContain("2,000.00");
    expect(html).toContain("2.90 R");
    expect(html).not.toContain("phase12-spacer");
  });
});
