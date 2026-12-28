import { pageMetadata } from "@/lib/site-metadata";
import { Dashboard } from "@/components/dashboard/Dashboard";

export const metadata = pageMetadata("Trading workspace","Use live exchange charts, technical indicators, drawings and paper-only engine verdicts.");

export default function TradingPage() {
  return <Dashboard />;
}
