import type { Metadata } from "next";
import { CrystalStage } from "@/components/crystal/CrystalStage";
import { Icon } from "@/components/icons";
import { ASSET_CLASSES } from "@/lib/catalogue";
import { AtlasCatalogue } from "./AtlasCatalogue";

export const metadata: Metadata = { title: "Atlas" };

export default function AtlasPage() {
  const featured = ASSET_CLASSES[0];
  return (
    <div className="wrap">
      <section className="page-intro inspector-layout" style={{ minHeight: 0, paddingBottom: 12 }}>
        <div className="specimen-copy" style={{ alignSelf: "center" }}>
          <div className="kicker">
            <Icon name="atlas" />
            Asset atlas
          </div>
          <h1 id="page-title" className="page-title" data-build="title">
            <span data-sample>Market</span> <em data-sample>atlas</em>
          </h1>
          <p>Every asset class InsightAxis can chart, with its data source and how fresh that data is. Crypto is live today; the rest arrive with the provider layer.</p>
        </div>
        {featured ? (
          <CrystalStage index={featured.crystal} name={featured.crystalName} code={featured.code} href={`/atlas/${featured.slug}`} priority />
        ) : null}
      </section>
      <AtlasCatalogue />
      <section className="section" aria-labelledby="heatmap-title">
        <div className="section-heading" data-build="panel">
          <h2 id="heatmap-title">Market heatmap</h2>
        </div>
        <div className="empty" data-build="panel">
          <Icon name="grid" />
          <h2>Heatmap arrives with multi-asset data</h2>
          <p>Phase 2 adds universal symbol search and the free providers. The heatmap only shows real quotes; delayed sources will be marked.</p>
        </div>
      </section>
    </div>
  );
}
