import { pageMetadata } from "@/lib/site-metadata";
import { AlertsPanel } from "@/components/alerts/AlertsPanel";

export const metadata = pageMetadata("Market alerts","Set price, indicator and pattern alerts and review their delivery.");

export default function AlertsPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <div className="kicker">
          Alerts
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>Market</span> <em data-sample>alerts</em>
        </h1>
        <p>Price levels, indicator crosses, patterns, wave invalidations and verdict changes, delivered in the app, to your browser and optionally to Telegram.</p>
      </section>
      <AlertsPanel />
    </div>
  );
}
