import type { Metadata } from "next";
import { BullStage } from "@/components/BullStage";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";
import { Heatmap } from "@/components/Heatmap";
import { Icon } from "@/components/icons";
import { AtlasCatalogue } from "./AtlasCatalogue";
import "./atlas.css";

export const metadata: Metadata = { title: "Atlas" };

export default function AtlasPage() {
  return (
    <div className="wrap atlas-overview">
      <section className="page-intro inspector-layout atlas-intro">
        <div className="specimen-copy" style={{ alignSelf: "center" }}>
          <div className="kicker">
            <Icon name="atlas" />
            Asset atlas
          </div>
          <h1 id="page-title" className="page-title" data-build="title">
            <span data-sample>Market</span> <em data-sample>atlas</em>
          </h1>
          <p>
            Bitcoin and Ethereum spot markets, plus gold and silver USDT perpetual markets.
          </p>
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
      <EvidenceStatsPanel title="Atlas evidence" />
    </div>
  );
}
