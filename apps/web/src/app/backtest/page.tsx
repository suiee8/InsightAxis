import type { Metadata } from "next";
import { BacktestHub } from "@/components/backtest/BacktestHub";

export const metadata: Metadata = {
  title: "Backtest · Strategy Validation & Analyst Replay",
  description: "Test algorithmic rules and engine verdict plans on historical market data with realistic fee and slippage models.",
};

export default function BacktestPage() {
  return <BacktestHub />;
}
