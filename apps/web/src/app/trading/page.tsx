import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { WatchlistCandleRefresh } from "@/components/phase12/WatchlistCandleRefresh";
import { WorkspaceDisclosure } from "@/components/WorkspaceDisclosure";

export const metadata: Metadata = {
  title: { absolute: "Trading — InsightAxis" },
};

export default function TradingPage() {
  return (
    <>
      <Dashboard />
      <WatchlistCandleRefresh />
      <WorkspaceDisclosure section="reference" />
    </>
  );
}
