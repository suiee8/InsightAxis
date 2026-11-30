import { MIN_PHASE12_SAMPLE, intervalLabel, rLabel, type Pool, type ReplayMetrics } from "./phase12";

export function replayExplanation(metrics?: ReplayMetrics, breadth?: Pick<Pool, "assets" | "positive_assets">): string {
  if (!metrics) return "Waiting for the saved replay summary.";
  if (metrics.n < MIN_PHASE12_SAMPLE) return `${metrics.n} of ${MIN_PHASE12_SAMPLE} resolved trades.`;
  const { n, gross_mean_r, cost_mean_r, net_mean_r, net_mean_ci } = metrics;
  if (gross_mean_r == null || cost_mean_r == null || net_mean_r == null) return "Gross, cost and net values are not recorded for this scope.";
  const comparison = breadth?.assets == null || breadth.positive_assets == null ? ""
    : ` At this timeframe, ${breadth.positive_assets} of ${breadth.assets} assets had a positive replay scope.`;
  return `${n.toLocaleString("en-US")} resolved trades. The mean was ${rLabel(gross_mean_r, 3)} gross, with ${rLabel(cost_mean_r, 3)} cost per trade and ${rLabel(net_mean_r, 3)} net (95% interval ${intervalLabel(net_mean_ci, (value) => rLabel(value, 3))}).${comparison}`;
}
