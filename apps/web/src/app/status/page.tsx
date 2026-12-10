import { PageTitle } from "@/components/PageTitle";
import type { Metadata } from "next";
import { StatusDetails } from "@/components/SystemStatus";
export const metadata: Metadata = {
  title: "System status", description: "Check exchange data freshness, evidence, and service readiness.",
  openGraph: { title: "InsightAxis system status", description: "Check exchange data freshness, evidence, and service readiness." },
};
export default function StatusPage() {
  return <div className="wrap"><header className="page-intro"><PageTitle primary="System" accent="status" /></header><StatusDetails /></div>;
}
