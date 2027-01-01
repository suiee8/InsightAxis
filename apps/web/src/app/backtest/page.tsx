import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
import { Phase6Evidence } from "@/components/Phase6Evidence";
import { BenchmarkHeadline } from "@/components/phase12/BenchmarkHeadline";
import { appMode } from "@/server/mode";
import { publishedBenchmarks } from "@/server/published-benchmarks";
import { pageMetadata } from "@/lib/site-metadata";
import { BacktestHub } from "@/components/backtest/BacktestHub";

export const metadata = pageMetadata("Strategy backtests","Compare archived simulated strategy results and the engine’s historical replays.");

export default function BacktestPage() {
  if (appMode() !== "demo") return <BacktestHub />;
  return (
    <div className="wrap">
      <header className="page-intro">
        <PageTitle primary="Strategy" accent="backtests" />
        <p>Compare historical results here. To run a new strategy or analyst replay, use a local or private workspace.</p>
        <nav className="evidence-jump" aria-label="Backtest results">
          <a className="button mini-btn" href="#phase6">Historical tests</a>
          <a className="button mini-btn" href="#benchmarks">Published benchmarks</a>
          <Link className="button mini-btn" href="/collection">Earlier replays</Link>
        </nav>
      </header>
      <Phase6Evidence />
      <BenchmarkHeadline benchmarks={publishedBenchmarks()} />
    </div>
  );
}
