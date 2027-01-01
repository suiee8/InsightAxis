import type { Metadata } from "next";
import { WorkspaceGuide } from "@/components/WorkspaceGuide";
import { MarketHeading, TradingLink } from "@/components/react-bits/MarketHeading";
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
        <MarketHeading />
        <div className="project-actions">
          <WorkspaceGuide />
          <TradingLink />
        </div>
      </header>
      <MarketDashboard />
    </div>
  );
}
