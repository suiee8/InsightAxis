import type { Metadata } from "next";
import { AlertsPanel } from "@/components/alerts/AlertsPanel";
import { Icon } from "@/components/icons";

export const metadata: Metadata = { title: "Alerts" };

export default function AlertsPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <div className="kicker">
          <Icon name="cube" />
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
