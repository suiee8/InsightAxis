import { pageMetadata } from "@/lib/site-metadata";
import { Dashboard } from "@/components/dashboard/Dashboard";

export const metadata = pageMetadata("Trading workspace","Use live exchange charts, technical indicators, drawings and historical wave and setup replays.");

export default function TradingPage() {
  return <Dashboard />;
}
