import { pageMetadata } from "@/lib/site-metadata";
import { EdgeStatusLabel } from "@/components/EdgeStatus";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { WatchlistCandleRefresh } from "@/components/phase12/WatchlistCandleRefresh";
import { WorkspaceDisclosure } from "@/components/WorkspaceDisclosure";

export const metadata = pageMetadata("Trading workspace","Use live exchange charts, technical indicators, drawings and paper-only engine verdicts.");

export default function TradingPage() {
  return (
    <>
      <div className="wrap-wide trading-edge"><EdgeStatusLabel /></div>
      <Dashboard />
      <WatchlistCandleRefresh />
      <WorkspaceDisclosure section="reference" />
    </>
  );
}
