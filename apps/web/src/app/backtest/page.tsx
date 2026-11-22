import type { Metadata } from "next";
import { BacktestPanel } from "@/components/backtest/BacktestPanel";
import { ReplayPanel } from "@/components/backtest/ReplayPanel";
import { Icon } from "@/components/icons";

export const metadata: Metadata = { title: "Backtest" };

export default function BacktestPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <div className="kicker">
          <Icon name="cube" />
          Backtest
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>Test a</span> <em data-sample>strategy</em>
        </h1>
        <p>Run a rule on past bars with fees and slippage, or walk it forward so the settings are chosen on one period and judged on the next.</p>
      </section>
      <BacktestPanel />
      <div className="ai">
        <ReplayPanel />
      </div>
    </div>
  );
}
