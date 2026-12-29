import type { Metadata } from "next";
import { WorkspaceGuide } from "@/components/WorkspaceGuide";
import { IntentLink } from "@/components/IntentLink";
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
      <header className="research-heading">
        <div>
          <p className="project-eyebrow">Binance · Market research</p>
          <h1>Dashboard</h1>
        </div>
        <div className="project-actions">
          <WorkspaceGuide />
          <IntentLink className="button" href="/trading/grid">Four charts</IntentLink>
          <IntentLink className="button primary" href="/trading">Open trading</IntentLink>
        </div>
      </header>
      <MarketDashboard />
    </div>
  );
}
