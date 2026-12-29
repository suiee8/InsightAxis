import type { Metadata } from "next";
import { WorkspaceGuide } from "@/components/WorkspaceGuide";
import { IntentLink } from "@/components/IntentLink";
import { MarketDashboard } from "@/components/home/MarketDashboard";
import { PageTitle } from "@/components/PageTitle";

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
          <PageTitle primary="Dashboard" className="dashboard-title" />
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
