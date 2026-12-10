import { pageMetadata } from "@/lib/site-metadata";
import { AiSettings } from "@/components/settings/AiSettings";

export const metadata = pageMetadata("AI models","Configure and test optional server-side providers for technical-analysis explanations.");

export default function AiSettingsPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>AI</span> <em data-sample>models</em>
        </h1>
        <p>Configure model providers and API keys for trade verdict writeups and analyst chat.</p>
      </section>
      <AiSettings />
    </div>
  );
}
