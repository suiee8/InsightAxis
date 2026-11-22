import type { Metadata } from "next";
import { AiSettings } from "@/components/settings/AiSettings";
import { Icon } from "@/components/icons";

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
        <p>Choose which models may write up a verdict. The numbers always come from the engines; a model only supplies the words.</p>
      </section>
      <AiSettings />
    </div>
  );
}
