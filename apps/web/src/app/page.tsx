import Link from "next/link";
import { BrandName } from "@/components/BrandName";
import { MarketDashboard } from "@/components/home/MarketDashboard";
import type { Metadata } from "next";

const description = "Exchange charts, deterministic market reads, and paper-trading evidence for Bitcoin, Ethereum, gold and silver.";
export const metadata: Metadata = { title: "Market dashboard", description, openGraph: { title: "InsightAxis market dashboard", description } };

export default function DashboardPage() {
  return (
    <div className="wrap project-home">
      <header className="project-intro">
        <h1><BrandName /> market dashboard</h1>
        <p>Chart Bitcoin, Ethereum, gold, and silver. Review trade setups, compare backtests, and track paper results in one workspace.</p>
        <Link className="button primary" href="/trading">Open Trading</Link>
      </header>
      <section className="evidence-panel" aria-labelledby="dashboard-edge">
        <h2 id="dashboard-edge">No configuration shows a validated edge</h2>
        <p>Unvalidated: paper trading only.</p>
        <Link href="/evidence">Review published evidence</Link>
      </section>
      <MarketDashboard />
      <nav className="project-links" aria-label="Research and saved work">
        <Link href="/evidence#market-evidence">Run replay</Link>
        <Link href="/collection">Open saved work</Link>
      </nav>
    </div>
  );
}
