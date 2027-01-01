import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
import { TimeZoneSelect } from "@/components/TimeZoneSelect";
import { WorkspaceGuide } from "@/components/WorkspaceGuide";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { pageMetadata } from "@/lib/site-metadata";

export const metadata = pageMetadata("Settings", "Manage chart time, notifications and account data.");

export default function Settings() {
  const demo = PUBLIC_MODE === "demo";
  return <div className="facet-wrap preferences">
    <header><PageTitle primary="Workspace" accent="settings" />
      <p>{PUBLIC_LIVE ? "Charts use Binance market data. Display preferences stay on this device." :
        demo ? "This demo is read-only. Explore the workspace with the guided tour." :
        "Choose how charts display time and manage the services you use."}</p></header>
    <section aria-label="Preferences">
      {(!demo || PUBLIC_LIVE) && <article><h2>Chart time</h2><p>Show chart times in UTC or use this device’s time zone.</p><TimeZoneSelect /></article>}
      {!demo && <>
        <article><h2>Price alerts</h2><p>Manage alert rules and notifications for this browser.</p><Link href="/alerts">Manage alerts</Link></article>
        <article><h2>AI explanations</h2><p>Choose a provider and manage saved keys. Explanations are optional.</p><Link href="/settings/ai">Provider settings</Link></article>
        <article><h2>Privacy</h2><p>Download a copy of your information or review what you can remove.</p><Link href="/privacy/manage">Manage my data</Link></article>
      </>}
      <article><h2>Getting started</h2><p>Follow a market from the first chart to a paper trade review.</p><WorkspaceGuide /></article>
      <article><h2>About InsightAxis</h2><p>See supported markets, capabilities and the current version.</p><Link href="/about">About this release</Link></article>
    </section>
  </div>;
}
