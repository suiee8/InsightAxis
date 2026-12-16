import type { Metadata } from "next";
import { BullStage } from "@/components/BullStage";
import { IntentLink } from "@/components/IntentLink";
import { PageTitle } from "@/components/PageTitle";
import { ProjectName } from "@/components/ProjectName";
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
      <section className="project-hero" aria-labelledby="page-title">
        <div className="project-hero-copy">
          <p className="project-eyebrow">{process.env.NEXT_PUBLIC_APP_MODE === "demo" ? "Read-only demo · Market snapshot" : "Market research workspace"}</p>
          <PageTitle id="page-title" className="project-hero-title" primary={<ProjectName />} accent="Dashboard" />
          <p>Track four Binance markets, inspect engine signals, and follow paper trades from plan to outcome.</p>
          <div className="project-actions">
            <IntentLink className="button primary" href="/trading">Open trading</IntentLink>
            <IntentLink className="button" href="/methodology">Methodology</IntentLink>
          </div>
        </div>
        <BullStage />
      </section>
      <MarketDashboard />
    </div>
  );
}
