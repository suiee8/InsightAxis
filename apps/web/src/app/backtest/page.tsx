import { pageMetadata } from "@/lib/site-metadata";
import { BacktestHub } from "@/components/backtest/BacktestHub";

export const metadata = pageMetadata("Strategy backtests","Compare archived simulated strategy results and the engine’s historical replays.");

export default function BacktestPage() {
  return <BacktestHub />;
}
