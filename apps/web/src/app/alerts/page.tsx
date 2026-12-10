import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { AlertsPanel } from "@/components/alerts/AlertsPanel";

export const metadata = pageMetadata("Market alerts","Set price, indicator and pattern alerts and review their delivery.");

export default function AlertsPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <PageTitle id="page-title" primary="Market" accent="alerts" />
        <p>Price levels, indicator crosses, patterns, wave invalidations and verdict changes, delivered in the app, to your browser and optionally to Telegram.</p>
      </section>
      <AlertsPanel />
    </div>
  );
}
