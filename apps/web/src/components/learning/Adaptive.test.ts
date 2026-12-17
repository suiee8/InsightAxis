import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PaperResults } from "./Adaptive";

function example(net: number) {
  const costs = { n: 2, gross: 4, execution: 2.25, funding: 0.05, erased: 1, losingTargets: 1, overRisk: 1, maxCost: 1.7 };
  const result = { n: 2, loss: .5, win: .5, net, costs };
  return { original: result, adaptive: result, missed: 0, avoided: 0 };
}

it("starts with prospective paper evidence and explains costs on the actual fill", () => {
  const metrics = example(-123);
  const other = { count: 10, completed: 10, excluded: 0, metrics, markets: {} };
  const paper = { count: 5, completed: 3, excluded: 1, metrics: example(1.8), markets: { "BTC/USDT": example(1.8) } };
  const html = renderToStaticMarkup(createElement(PaperResults, {
    data: { count: 25, completed: 23, metrics, streams: { paper, history: other, live: other } },
  }));
  expect(html).toContain("Forward paper trades");
  expect(html).toContain("5 opportunities · 3 completed");
  expect(html).toContain("1 excluded");
  expect(html).toContain("BTC/USDT");
  expect(html).toContain("1.80R net");
  expect(html).toContain("1.70R");
  expect(html).not.toContain("-123.00R");
});

it("labels legacy aggregate responses and does not imply that missing costs are zero", () => {
  const blank = { n: 0, loss: null, win: null, net: 0 };
  const metrics = { original: blank, adaptive: blank, missed: 0, avoided: 0 };
  const html = renderToStaticMarkup(createElement(PaperResults, { data: { count: 1, completed: 0, metrics } }));
  expect(html).toContain("All sources combined");
  expect(html).toContain("No eligible trades");
  expect(html).toContain("No complete cost records");
  expect(html).not.toContain("0.00R");
});

it("shows a single cost breakdown when every decision was identical", () => {
  const metrics = { ...example(1.8), sameDecisions: true };
  const html = renderToStaticMarkup(createElement(PaperResults, { data: { count: 2, completed: 2, metrics } }));
  expect(html).toContain("Every adaptive decision matched");
  expect(html.match(/2.25R fees/g)).toHaveLength(1);
});

it("separates overlapping totals from non-overlapping forward windows and their cost stress", () => {
  const metrics = example(1.8);
  const stream = { count: 3, completed: 2, excluded: 0, metrics, markets: {} };
  const original = { fills: 1, net: .6, stress: -.2 };
  function render(stress: number | null, sameDecisions: boolean) {
    const windows = { count: 1, original: { ...original, stress }, adaptive: original, sameDecisions };
    const streams = { paper: { ...stream, windows }, live: stream, history: stream };
    return renderToStaticMarkup(createElement(PaperResults, { data: { ...stream, streams } }));
  }
  const html = render(-.2, true);
  expect(html).toContain("1.80R net");
  expect(html).toContain("1 non-overlapping window");
  expect(html.match(/-0.20R with fees and slippage doubled/g)).toHaveLength(1);
  expect(render(null, false)).toContain("Double-cost result unavailable");
});
