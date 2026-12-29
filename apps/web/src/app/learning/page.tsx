import { LearningView } from "@/components/learning/LearningView";
import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";

export const metadata = pageMetadata("Learning", "Inspect recorded analysis dossiers, trade outcomes, and offline calibration evidence.");

export default function LearningPage() {
  return <div className="wrap-wide">
    <header className="page-intro"><PageTitle primary="Trade" accent="learning" animate={false} /></header>
    {process.env.NEXT_PUBLIC_APP_MODE === "demo" ? (
      <section className="evidence-panel">
        <h2>Adaptive recommendations</h2>
        <p>The private app records each trade idea and checks the next 48 candles. It compares the original plan with adjusted levels, a skipped trade and the opposite direction.</p>
        <p>A model can filter trades or adjust levels only after it passes independent paper tests. The opposite direction stays hypothetical.</p>
        <p>Recommendations, performance records and model controls are available only in the private workspace.</p>
      </section>
    ) : <LearningView />}
  </div>;
}
