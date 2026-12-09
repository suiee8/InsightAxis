import type { Metadata } from "next";
import Link from "next/link";
import { MarketDashboard } from "@/components/home/MarketDashboard";
import { ProjectName } from "@/components/ProjectName";

const description = "Exchange charts, deterministic market reads, and paper-trading evidence for Bitcoin, Ethereum, gold and silver.";
export const metadata: Metadata = {
  title: { absolute: "InsightAxis — Dashboard" },
  description,
  openGraph: { title: "InsightAxis — Dashboard", description },
};

export default function DashboardPage() {
  return (
    <div className="facet-wrap project-home">
      <section className="workspace-intro" aria-labelledby="page-title">
        <div className="workspace-intro-copy">
          <p className="workspace-brand"><ProjectName /><span>Market workspace</span></p>
          <h1 id="page-title" data-build="title">Markets at a <em>glance</em></h1>
          <p>Track live quotes, published market reads, paper activity, and recent alerts.</p>
        </div>
        <nav className="workspace-intro-actions" aria-label="Dashboard shortcuts">
          <Link className="facet-button facet-primary" href="/trading" data-build="control">Open trading</Link>
          <Link className="facet-button facet-secondary" href="/atlas">Browse markets</Link>
          <Link className="facet-section-link" href="/evidence#forward-paper">Start paper logging</Link>
        </nav>
      </section>
      <MarketDashboard />
      <section className="evidence-panel" aria-labelledby="dashboard-edge" data-build="panel">
        <h2 id="dashboard-edge">No configuration shows a validated edge</h2>
        <p>Unvalidated: paper trading only.</p>
        <Link href="/evidence">Review published evidence</Link>
      </section>
      <nav className="project-links" aria-label="Research and saved work">
        <Link href="/evidence#market-evidence">Run replay</Link>
        <Link href="/collection#market-research">Open saved work</Link>
      </nav>
    </div>
  );
}
