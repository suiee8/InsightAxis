import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { ReferenceTools } from "@/components/phase12/ReferenceTools";
import type { ReferenceSnapshot } from "@/lib/phase12";
import { readPhase12 } from "@/server/phase12";

// The root layout's title template only applies to child segments, so this one is absolute.
export const metadata: Metadata = {
  title: { absolute: "Dashboard — InsightAxis" },
};

async function SavedReferenceTools() {
  await connection();
  return <ReferenceTools initial={await readPhase12<ReferenceSnapshot>("stats/reference.json")} />;
}

export default function DashboardPage() {
  return <><Dashboard /><Suspense fallback={<p className="wrap-wide" role="status">Loading reference tools…</p>}><SavedReferenceTools /></Suspense></>;
}
