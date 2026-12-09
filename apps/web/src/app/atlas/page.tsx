import Link from "next/link";
import { FacetIcon } from "@/components/facet/FacetIcon";
import { SpecimenCatalogue } from "@/components/facet/SpecimenCatalogue";
import { pageMetadata } from "@/lib/site-metadata";
import { BullStage } from "@/components/BullStage";
import { WorkspaceDisclosure } from "@/components/WorkspaceDisclosure";
import { Heatmap } from "@/components/Heatmap";
import { Icon } from "@/components/icons";
import { AtlasCatalogue } from "./AtlasCatalogue";
import "./atlas.css";

export const metadata = pageMetadata("Atlas", "Inspect six crystalline forms and explore the four Binance markets in InsightAxis.");

export default function AtlasPage() {
  return (
    <div className="facet-wrap atlas-overview">
      <section className="facet-page-intro">
        <div className="facet-kicker"><FacetIcon name="atlas" />Specimen archive</div>
        <h1 id="page-title" className="facet-page-title" data-build="title"><span data-sample>Specimen</span>{" "}<em data-sample>atlas</em></h1>
        <p>Choose a form to inspect its facets in three dimensions. <Link className="facet-inline-link" href="#market-atlas">View markets</Link></p>
      </section>
      <SpecimenCatalogue />
      <section className="page-intro inspector-layout atlas-intro" id="market-atlas">
        <div className="specimen-copy" style={{ alignSelf: "center" }}>
          <div className="kicker">
            <Icon name="grid" />
            Asset atlas
          </div>
          <h2 className="page-title" data-build="title">
            <span data-sample>Market</span> <em data-sample>atlas</em>
          </h2>
        </div>
        <BullStage />
      </section>
      <AtlasCatalogue />
      <section className="section" aria-labelledby="heatmap-title">
        <div className="section-heading" data-build="panel">
          <h2 id="heatmap-title">Market heatmap</h2>
        </div>
        <Heatmap />
      </section>
      <WorkspaceDisclosure section="atlas" />
    </div>
  );
}
