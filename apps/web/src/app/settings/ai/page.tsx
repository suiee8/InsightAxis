import { PrivateFeature } from "@/components/PrivateFeature";
import { appMode } from "@/server/mode";
import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { AiSettings } from "@/components/settings/AiSettings";

export const metadata = pageMetadata("AI models","Configure and test optional server-side providers for technical-analysis explanations.");

export default function AiSettingsPage() {
  if (appMode() === "demo") {
    return <PrivateFeature title="AI models">
      Manage provider keys and optional AI explanations in your private workspace. The public site only displays engine results.
    </PrivateFeature>;
  }
  return (
    <div className="wrap">
      <section className="page-intro">
        <PageTitle id="page-title" primary="AI" accent="models" />
        <p>Configure model providers and API keys for trade verdict writeups and analyst chat.</p>
      </section>
      <AiSettings />
    </div>
  );
}
