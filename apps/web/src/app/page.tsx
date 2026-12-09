import type { Metadata } from "next";
import Link from "next/link";
import { FacetIcon } from "@/components/facet/FacetIcon";
import { SpecimenCards } from "@/components/facet/SpecimenCatalogue";
import { SpecimenStage } from "@/components/facet/SpecimenStage";
import { specimens } from "@/components/facet/specimens";
import { MarketDashboard } from "@/components/home/MarketDashboard";

const description = "Exchange charts, deterministic market reads, and paper-trading evidence for Bitcoin, Ethereum, gold and silver.";
export const metadata: Metadata = { title: "Crystal Observatory", description, openGraph: { title: "InsightAxis Crystal Observatory", description } };

export default function DashboardPage() {
  return (
    <div className="facet-wrap project-home">
      <section className="facet-dashboard-hero" aria-labelledby="page-title">
        <div className="facet-hero-copy">
          <div className="facet-kicker"><FacetIcon name="star" />Interactive 3D atlas</div>
          <h1 id="page-title" className="facet-hero-title" data-build="title">
            <span data-sample>Crystal</span><em data-sample>Observatory</em>
          </h1>
          <p className="facet-hero-description">Six crystalline forms suspended in space. Rotate a specimen to explore its geometry.</p>
          <div className="facet-hero-actions">
            <Link className="facet-button facet-primary" href="/atlas" data-build="control"><FacetIcon name="grid" />Explore atlas</Link>
            <Link className="facet-section-link" href="/trading">Open Trading</Link>
          </div>
        </div>
        <SpecimenStage specimen={specimens[0]} />
      </section>
      <section className="facet-section" aria-labelledby="index-title">
        <div className="facet-section-heading" data-build="panel">
          <h2 id="index-title">Specimen index</h2>
          <Link href="/atlas" className="facet-section-link">View all {specimens.length}<FacetIcon name="list" /></Link>
        </div>
        <SpecimenCards entries={specimens.slice(0, 3)} dashboard />
      </section>
      <section className="evidence-panel" aria-labelledby="dashboard-edge" data-build="panel">
        <h2 id="dashboard-edge">No configuration shows a validated edge</h2>
        <p>Unvalidated: paper trading only.</p>
        <Link href="/evidence">Review published evidence</Link>
      </section>
      <MarketDashboard />
      <nav className="project-links" aria-label="Research and saved work">
        <Link href="/evidence#market-evidence">Run replay</Link>
        <Link href="/collection#market-research">Open saved work</Link>
      </nav>
    </div>
  );
}
