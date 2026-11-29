import type { Metadata } from "next";
import { AiSettings } from "@/components/settings/AiSettings";
import { Icon } from "@/components/icons";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

export const metadata: Metadata = { title: "AI models" };

export default function AiSettingsPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <div className="kicker">
          <Icon name="cube" />
          Settings
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>AI</span> <em data-sample>models</em>
        </h1>
        <p>Configure model providers and API keys for trade verdict writeups and analyst chat.</p>
      </section>
      <AiSettings />
      <EvidenceStatsPanel title="Engine evidence for model writeups" />
    </div>
  );
}
