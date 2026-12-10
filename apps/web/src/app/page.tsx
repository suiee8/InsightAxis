import type { Metadata } from "next";
import Link from "next/link";
import { BullStage } from "@/components/BullStage";
import { StarfieldEntrance } from "@/components/Starfield";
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
      <StarfieldEntrance />
      <section className="project-hero" aria-labelledby="page-title">
        <div className="project-hero-copy">
          <p className="project-eyebrow">Market research workspace</p>
          <h1 id="page-title"><span data-entrance-title>InsightAxis</span> <em data-entrance-title>Dashboard</em></h1>
          <p>Track four Binance markets, inspect engine signals, and follow paper trades from plan to outcome.</p>
          <div className="project-actions">
            <Link className="button primary" href="/trading">Open trading</Link>
            <Link className="button" href="/methodology">Methodology</Link>
          </div>
        </div>
        <BullStage />
      </section>
      <MarketDashboard />
    </div>
  );
}
