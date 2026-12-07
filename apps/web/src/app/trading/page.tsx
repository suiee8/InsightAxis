import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { WatchlistCandleRefresh } from "@/components/phase12/WatchlistCandleRefresh";
import { ReferenceTools } from "@/components/phase12/ReferenceTools";
import { readActiveReference } from "@/server/phase12";

// The root layout's title template only applies to child segments, so this one is absolute.
export const metadata: Metadata = {
  title: { absolute: "Trading — InsightAxis" },
};

async function SavedReferenceTools() {
  await connection();
  return <ReferenceTools initial={await readActiveReference()} />;
}

export default function TradingPage() {
  return (
    <>
      <Dashboard />
      <WatchlistCandleRefresh />
      <details className="wrap-wide workspace-disclosure">
        <summary>Reference tools</summary>
        <Suspense fallback={<p role="status">Loading reference tools…</p>}>
          <SavedReferenceTools />
        </Suspense>
      </details>
    </>
  );
}
