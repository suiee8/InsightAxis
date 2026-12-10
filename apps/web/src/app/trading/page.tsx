import { PageTitle } from "@/components/PageTitle";
import { Suspense } from "react";
import { pageMetadata } from "@/lib/site-metadata";
import { Dashboard } from "@/components/dashboard/Dashboard";

export const metadata = pageMetadata("Trading workspace","Use live exchange charts, technical indicators, drawings and paper-only engine verdicts.");

export default function TradingPage() {
  return (
    <Suspense fallback={<div className="wrap-wide"><PageTitle primary="Trading" accent="workspace" animate={false} /><p role="status">Preparing market data…</p></div>}>
      <Dashboard />
    </Suspense>
  );
}
