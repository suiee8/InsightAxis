import type { Metadata } from "next";
import Link from "next/link";
import { MarketDashboard } from "@/components/home/MarketDashboard";

const description = "Exchange charts, rule-based market analysis, and paper-trading research for Bitcoin, Ethereum, gold, and silver.";
export const metadata: Metadata = {
  title: { absolute: "InsightAxis — Dashboard" },
  description,
  openGraph: { title: "InsightAxis — Dashboard", description },
};

export default function DashboardPage() {
  return (
    <div className="facet-wrap project-home">
      <header className="dashboard-intro">
        <div>
          <h1 className="page-title">Market dashboard</h1>
          <p>Binance quotes, technical analysis, and paper trading.</p>
        </div>
        <div className="project-actions">
          <Link className="button" href="/methodology">Methodology</Link>
          <Link className="button primary" href="/trading">Open trading</Link>
        </div>
      </header>
      <MarketDashboard />
    </div>
  );
}
